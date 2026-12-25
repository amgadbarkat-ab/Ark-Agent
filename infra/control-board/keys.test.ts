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
  const make = async (name = "coo daily report", kind = "numbers") => {
    const page = await browser.post("/keys", {
      csrf,
      action: "make",
      kind,
      name,
    });
    return {
      page,
      key: page.text.match(/arkboard_(ro|cs)_[A-Za-z0-9_-]{43}/)?.[0] ?? "",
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
    await admin.t.sql.run(
      "INSERT INTO read_keys (name, key_hash, created_at, created_by, expires_at, used_hour, used) VALUES ('of-an-owner', 'x', 1, 'maria', 2, 0, 0)",
    );
    expect((await admin.browser.get("/keys")).text).not.toContain(
      "of-an-owner",
    );
    expect((await admin.make()).page.status).toBe(403);
    current?.cleanup();
    const { t, make } = await setup();
    t.clock.now += 15 * 60_000 + 1;
    expect((await make()).page.location).toBe("/confirm?back=%2Fkeys");
    expect(await t.sql.all("SELECT * FROM read_keys")).toEqual([]);
  });
});

describe("keys for support cases, and the switch", () => {
  test("an owner makes one of its own kind, sees it once, and ends it with one press", async () => {
    const { t, browser, csrf, make, read } = await setup();
    const numbers = (await make("report")).key;
    const { key } = await make("support desk", "cases");
    expect(numbers).toStartWith("arkboard_ro_");
    expect(key).toStartWith("arkboard_cs_");
    const page = (await browser.get("/keys")).text;
    expect(page).not.toContain(key);
    expect(page).toContain("support desk");
    const rows = JSON.stringify(await t.sql.all("SELECT * FROM case_keys"));
    expect(rows).not.toContain(key);
    expect(rows).toContain(t.sha256(key));
    // It never reads the board's numbers.
    expect((await read(key)).status).toBe(401);
    expect((await read(numbers)).status).toBe(200);
    // Each kind counts by itself: ending number 1 of one kind leaves the other.
    await browser.post("/keys", {
      csrf,
      action: "end",
      kind: "cases",
      id: "1",
    });
    expect((await read(numbers)).status).toBe(200);
    const ended = await t.sql.first<{ ended_at: number }>(
      "SELECT ended_at FROM case_keys WHERE id = 1",
    );
    expect(ended?.ended_at).toBe(t.clock.now);
    const rowsOfAudit = await readAudit(t.sql, 50, 0);
    expect(
      rowsOfAudit
        .filter((row) => row.target === "case-key:1")
        .map((row) => row.action),
    ).toEqual(["key.end", "key.make"]);
    expect(JSON.stringify(rowsOfAudit)).not.toContain(key);
  });

  test("a key of no known kind is not made", async () => {
    const { t, make } = await setup();
    expect((await make("x1", "everything")).page.status).toBe(400);
    expect(await t.sql.all("SELECT * FROM case_keys")).toEqual([]);
    expect(await t.sql.all("SELECT * FROM read_keys")).toEqual([]);
  });

  test("the switch is off until an owner puts it on, and off again at once", async () => {
    const { t, browser, csrf } = await setup();
    expect((await browser.get("/keys")).text).toContain(
      "Off: the assistant can read and write nothing.",
    );
    await browser.post("/keys", { csrf, action: "cases-on" });
    expect((await browser.get("/keys")).text).toContain(
      "On: with a key for support cases, the assistant reads them and writes drafts. A person sends each answer.",
    );
    await browser.post("/keys", { csrf, action: "cases-off" });
    expect((await browser.get("/keys")).text).toContain(
      "Off: the assistant can read and write nothing.",
    );
    expect(
      (await readAudit(t.sql, 50, 0))
        .filter((row) => row.target === "setting:assistant-cases")
        .map((row) => [row.actor, row.action, row.detail]),
    ).toEqual([
      ["maria", "setting.change", "off"],
      ["maria", "setting.change", "on"],
    ]);
  });

  test("only an owner, and only after a fresh check", async () => {
    const admin = await setup("admin");
    expect(
      (
        await admin.browser.post("/keys", {
          csrf: admin.csrf,
          action: "cases-on",
        })
      ).status,
    ).toBe(403);
    expect((await admin.make("x1", "cases")).page.status).toBe(403);
    current?.cleanup();
    const { t, browser, csrf, make } = await setup();
    t.clock.now += 15 * 60_000 + 1;
    for (const answer of [
      (await make("x1", "cases")).page,
      await browser.post("/keys", { csrf, action: "cases-on" }),
    ])
      expect(answer.location).toBe("/confirm?back=%2Fkeys");
    expect(await t.sql.all("SELECT * FROM case_keys")).toEqual([]);
    expect(await t.sql.all("SELECT * FROM board_settings")).toEqual([]);
  });

  test("an administrator may switch it off, not on, and no other role sees it", async () => {
    const { t, browser, csrf } = await setup("admin");
    const set = (action: string) => browser.post("/keys", { csrf, action });
    const value = async () =>
      (
        await t.sql.first<{ value: string }>(
          "SELECT value FROM board_settings WHERE name = 'assistant-cases'",
        )
      )?.value;
    await t.sql.run(
      "INSERT INTO board_settings (name, value, changed_at, changed_by) VALUES ('assistant-cases', 'on', 1, 'x')",
    );
    expect((await browser.get("/")).text).toContain('href="/keys"');
    const on = (await browser.get("/keys")).text;
    expect(on).toContain('value="cases-off"');
    expect(on).not.toContain("Make a key");
    expect((await set("cases-off")).location).toBe("/keys");
    expect(await value()).toBe("off");
    const off = (await browser.get("/keys")).text;
    expect(off).not.toContain('value="cases-on"');
    expect(off).toContain("Only an owner can switch it on.");
    for (const action of ["cases-on", "end", "make"])
      expect((await set(action)).status).toBe(403);
    expect(await value()).toBe("off");
    // As every such change: only after a fresh check.
    t.clock.now += 15 * 60_000 + 1;
    expect((await set("cases-off")).location).toBe("/confirm?back=%2Fkeys");
    await t.addAccount("eleni", "support");
    const support = t.browser();
    await support.signIn("eleni", t.code("eleni"));
    expect((await support.get("/")).text).not.toContain('href="/keys"');
    expect((await support.get("/keys")).status).toBe(403);
    expect(
      (
        await support.post("/keys", {
          csrf: Browser.csrfFrom((await support.get("/")).text),
          action: "cases-off",
        })
      ).status,
    ).toBe(403);
  });

  test("before the schema step the board works on, the assistant is off, and an account can be disabled", async () => {
    const { t, browser, csrf, make } = await setup();
    for (const table of [
      "assistant_writes",
      "case_access",
      "case_keys",
      "board_settings",
      "case_needs_person",
    ])
      await t.sql.run(`DROP TABLE ${table}`);
    const { key, page } = await make("report");
    expect([page.status, key.slice(0, 12)]).toEqual([200, "arkboard_ro_"]);
    expect(page.text).toContain("Run the schema step first");
    for (const action of ["cases-on", "cases-off"])
      expect((await browser.post("/keys", { csrf, action })).status).toBe(503);
    expect((await make("support desk", "cases")).page.status).toBe(503);
    await t.addAccount("eleni", "owner");
    for (const action of ["reset", "disable"]) {
      await t.sql.run(
        "UPDATE accounts SET status = 'active' WHERE username = 'eleni'",
      );
      await browser.post("/accounts", { csrf, action, username: "eleni" });
      expect(
        await t.sql.all("SELECT status FROM accounts WHERE username = 'eleni'"),
      ).toEqual([{ status: action === "reset" ? "pending" : "disabled" }]);
    }
  });
});
