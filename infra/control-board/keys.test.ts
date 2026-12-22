import { afterEach, describe, expect, test } from "bun:test";
import { readAudit } from "./audit";
import { openCase } from "./cases";
import { KEY_MS, MAX_READINGS_PER_HOUR } from "./keys";
import { Browser, type TestBoard, testBoard } from "./test-helpers";

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function setup(role: "owner" | "admin" = "owner") {
  const t = await testBoard();
  current = t;
  await t.addAccount("maria", role);
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  const csrf = Browser.csrfFrom((await browser.get("/")).text);
  const make = async (name = "coo daily report") => {
    const page = await browser.post("/keys", { csrf, action: "make", name });
    return {
      page,
      key: page.text.match(/arkboard_ro_[A-Za-z0-9_-]{43}/)?.[0] ?? "",
    };
  };
  /** The helper: no cookie, no browser headers, only the key. */
  const read = async (key: string, init: RequestInit = {}) => {
    const answer = await t.board.fetch(
      new Request("https://board.example/operator/status", {
        ...init,
        headers: { authorization: `Bearer ${key}` },
      }),
      "198.51.100.9",
    );
    const text = await answer.text();
    return { status: answer.status, text, body: JSON.parse(text || "null") };
  };
  return { t, browser, csrf, make, read };
}

describe("read-only keys", () => {
  test("an owner makes one, sees it once, and only its hash is kept", async () => {
    const { t, browser, make } = await setup();
    expect((await browser.get("/")).text).toContain('href="/keys"');
    const { key } = await make();
    expect(key).not.toBe("");
    expect((await browser.get("/keys")).text).not.toContain(key);
    const rows = await t.sql.all("SELECT * FROM read_keys");
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(JSON.stringify(rows)).toContain(t.sha256(key));
    const [made] = (await readAudit(t.sql, 5, 0)).filter(
      (row) => row.action === "key.make",
    );
    expect(made).toMatchObject({ actor: "maria", detail: "coo daily report" });
    expect(JSON.stringify(await readAudit(t.sql, 50, 0))).not.toContain(key);
  });

  test("it reads the numbers, and nothing a customer wrote", async () => {
    const { t, make, read } = await setup();
    await openCase(
      t.sql,
      {
        customerId: "demo-clinic",
        channel: "in-app",
        language: "en",
        priority: "urgent",
        plan: "trial",
        subject: "SECRET-SUBJECT",
        note: "SECRET-NOTE",
      },
      "maria",
      t.clock.now,
    );
    const { key } = await make();
    const seen = await read(key);
    expect(seen.status).toBe(200);
    expect(seen.body.cases).toEqual({ open: 1, urgent: 1, overdue: 0 });
    expect(seen.body.chats).toEqual({ waiting: 0 });
    expect(seen.body.totals.customers).toBeGreaterThan(0);
    expect(seen.body.trials.length).toBe(seen.body.totals.trial);
    expect(seen.body.phone.length).toBeGreaterThan(0);
    expect(
      seen.body.services.map((one: { name: string }) => one.name),
    ).toContain("Phone relay");
    expect(seen.text).not.toMatch(/SECRET|@|detail|error/);
    expect((await readAudit(t.sql, 1, 0))[0]).toMatchObject({
      actor: "key:coo daily report",
      action: "status.read",
      outcome: "ok",
    });
  });

  test("it opens no page, no chat and no change", async () => {
    const { t, make, read } = await setup();
    const { key } = await make();
    expect((await read(key, { method: "POST" })).status).toBe(405);
    for (const path of [
      "/",
      "/keys",
      "/cases",
      "/customers",
      `/operator/chats/${"a".repeat(32)}`,
    ]) {
      const answer = await t.board.fetch(
        new Request(`https://board.example${path}`, {
          headers: { authorization: `Bearer ${key}` },
        }),
        "198.51.100.9",
      );
      expect(answer.status).toBe(303);
    }
  });

  test("a wrong key, an ended one and one that has run out are refused", async () => {
    const { t, browser, csrf, make, read } = await setup();
    const { key } = await make();
    expect((await read(`arkboard_ro_${"a".repeat(43)}`)).status).toBe(401);
    expect((await read("")).status).toBe(401);
    t.clock.now += 60_000;
    await browser.post("/keys", { csrf, action: "end", id: "1" });
    expect((await read(key)).status).toBe(401);
    const second = (await make("another")).key;
    t.clock.now += KEY_MS - 1;
    expect((await read(second)).status).toBe(200);
    t.clock.now += 1;
    expect((await read(second)).status).toBe(401);
  });

  test("an owner's keys end with the account, and do not come back with it", async () => {
    const { t, make, read } = await setup();
    const { key } = await make();
    expect((await read(key)).status).toBe(200);
    await t.addAccount("eleni", "owner");
    const eleni = t.browser();
    await eleni.signIn("eleni", t.code("eleni"));
    const csrf = Browser.csrfFrom((await eleni.get("/accounts")).text);
    await eleni.post("/accounts", {
      csrf,
      action: "disable",
      username: "maria",
    });
    expect((await read(key)).status).toBe(401);
    await t.sql.run(
      "UPDATE accounts SET status = 'active' WHERE username = 'maria'",
    );
    expect((await read(key)).status).toBe(401);
  });

  test("a key stops when its owner is no longer an owner, however that was changed", async () => {
    const { t, make, read } = await setup();
    const { key } = await make();
    await t.sql.run(
      "UPDATE accounts SET role = 'support' WHERE username = 'maria'",
    );
    expect((await read(key)).status).toBe(401);
  });

  test("at most 30 readings an hour, also when they come together", async () => {
    const { t, make, read } = await setup();
    const { key } = await make();
    const answers = await Promise.all(
      Array.from({ length: MAX_READINGS_PER_HOUR + 5 }, () => read(key)),
    );
    expect(answers.filter((one) => one.status === 200)).toHaveLength(
      MAX_READINGS_PER_HOUR,
    );
    t.clock.now += 3_600_000;
    expect((await read(key)).status).toBe(200);
  });

  test("only an owner, and only after a fresh check", async () => {
    const admin = await setup("admin");
    expect((await admin.browser.get("/")).text).not.toContain('href="/keys"');
    expect((await admin.browser.get("/keys")).status).toBe(403);
    expect((await admin.make()).page.status).toBe(403);
    current?.cleanup();
    const { t, make } = await setup();
    t.clock.now += 15 * 60_000 + 1;
    expect((await make()).page.location).toBe("/confirm?back=%2Fkeys");
    expect(await t.sql.all("SELECT * FROM read_keys")).toEqual([]);
  });
});
