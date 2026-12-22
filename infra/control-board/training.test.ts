import { afterEach, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { readAudit } from "./audit";
import { casesExtension, getCase } from "./cases";
import { signIntake } from "./intake";
import { appOrders } from "./orders";
import { ORIGIN, type TestBoard, testBoard } from "./test-helpers";
import { sweepTraining, trainingExtension } from "./training";
import type { R2Bucket } from "./workers";

const SECRET = "intake-secret-for-tests-0123456789abcdef";
const SUB = "sub_train1";
const DAY = 86_400_000;
const PACKAGE = JSON.stringify({
  format: 1,
  goal: "Answer <b>faster</b>",
  context: "A shop in Athens",
  months: 3,
  agents: [{ name: "Front Desk" }, { name: "Writer" }],
});
const ORDER = {
  kind: "training",
  customerId: "demo-shop",
  subscriptionId: SUB,
  requestId: "11111111-2222-4333-8444-555555555555",
  agents: 2,
  status: "active",
  orderedAt: "2026-11-18T08:00:00Z",
  paidUntil: "2026-12-18T08:00:00Z",
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function setup(
  role: "owner" | "admin" | "support" | "read-only" = "admin",
  withBucket = true,
) {
  const objects = new Map<string, string>();
  const state = { down: false };
  const bucket: R2Bucket | null = withBucket
    ? {
        put: async (key, value) => void objects.set(key, value),
        get: async (key) => {
          const found = objects.get(key);
          return found === undefined ? null : { text: async () => found };
        },
        delete: async (key) => {
          if (state.down) throw new Error("no answer");
          objects.delete(key);
        },
        list: async ({ prefix }) => ({
          objects: [...objects.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((key) => ({ key })),
        }),
      }
    : null;
  const t = await testBoard((sql, clock) => {
    const now = () => clock.now;
    return [
      casesExtension(sql, {}),
      trainingExtension(sql, { secret: SECRET, bucket, now }),
      appOrders(sql, { secret: SECRET, now }),
    ];
  });
  current = t;
  await t.addAccount("maria", role);
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  const signed = async (path: string, body: unknown, secret = SECRET) => {
    const text = JSON.stringify(body);
    const time = String(Math.floor(t.clock.now / 1000));
    const nonce = randomBytes(18).toString("base64url");
    const response = await t.board.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: "POST",
        body: text,
        headers: {
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": signIntake(secret, time, nonce, text),
        },
      }),
      "192.0.2.9",
    );
    return response.status;
  };
  const order = (more: Record<string, unknown> = {}) =>
    signed("/intake/order", { ...ORDER, ...more });
  const send = (more: Record<string, unknown> = {}, secret = SECRET) =>
    signed(
      "/intake/training",
      {
        ...ORDER,
        package: PACKAGE,
        sha256: sha(PACKAGE),
        agreedVersion: "2026-12-22",
        agreedAt: "2026-11-18T07:59:00Z",
        ...more,
      },
      secret,
    );
  const row = () =>
    t.sql.first<Record<string, unknown>>(
      "SELECT * FROM training_orders WHERE subscription_id = ?",
      SUB,
    );
  const csrf = (page: string) => /name="csrf" value="([^"]+)"/.exec(page)?.[1];
  const act = async (fields: Record<string, string>) => {
    const page = await browser.get(`/training/${SUB}`);
    return browser.post(`/training/${SUB}`, {
      csrf: csrf(page.text) ?? "",
      ...fields,
    });
  };
  return { ...t, bucket, objects, state, browser, order, send, row, act };
}

describe("an order", () => {
  test("opens once with a case, and shows on the Training page and the customer's", async () => {
    const t = await setup();
    expect(await t.order()).toBe(200);
    expect(await t.order({ paidUntil: "2027-01-18T08:00:00Z" })).toBe(200);
    const row = await t.row();
    expect(row).toMatchObject({
      payment: "active",
      stage: "ordered",
      paid_until: "2027-01-18T08:00:00Z",
    });
    const made = await getCase(t.sql, row?.case_number as number);
    expect(made?.subject).toBe("Train your agents: 2 digital employees");
    expect(
      await t.sql.first<{ n: number }>(
        "SELECT COUNT(*) AS n FROM training_orders",
      ),
    ).toEqual({ n: 1 });
    const list = await t.browser.get("/training");
    expect(list.text).toContain("demo-shop");
    expect(list.text).toContain("Waiting for the package");
    expect((await t.browser.get("/customers/demo-shop")).text).toContain(
      `/training/${SUB}`,
    );
  });

  test("another customer cannot take it over, and an ended one stays ended", async () => {
    const t = await setup();
    await t.order();
    expect(await t.order({ customerId: "demo-clinic" })).toBe(409);
    await t.order({ status: "ended" });
    await t.order({ status: "active" });
    expect((await t.row())?.payment).toBe("ended");
  });

  test("what is not an order is refused", async () => {
    const t = await setup();
    for (const bad of [
      { agents: 0 },
      { agents: 21 },
      { status: "free" },
      { subscriptionId: "x" },
      { orderedAt: "soon" },
    ])
      expect(await t.order(bad)).toBe(400);
    expect(await t.row()).toBeNull();
  });
});

describe("a package", () => {
  test("only with blackark.uk's signature, whole, and once", async () => {
    const t = await setup();
    expect(await t.send({}, "x".repeat(40))).toBe(403);
    expect(await t.send({ sha256: sha("other") })).toBe(400);
    // Fewer paid than are in it.
    expect(await t.send({ agents: 1 })).toBe(400);
    expect(t.objects.size).toBe(0);
    expect(await t.send()).toBe(200);
    expect(await t.send()).toBe(200);
    // What was read and paid for does not change afterwards.
    const other = PACKAGE.replace("faster", "slower");
    expect(await t.send({ package: other, sha256: sha(other) })).toBe(200);
    expect([...t.objects.values()]).toEqual([PACKAGE]);
    expect(await t.row()).toMatchObject({
      stage: "received",
      goal: "Answer <b>faster</b>",
      months: 3,
      agreed_version: "2026-12-22",
      agreed_at: "2026-11-18T07:59:00Z",
    });
  });

  test("larger than any other message is taken; none is without a bucket", async () => {
    const t = await setup();
    const large = JSON.stringify({
      ...JSON.parse(PACKAGE),
      context: "x".repeat(2_400_000),
    });
    expect(await t.send({ package: large, sha256: sha(large) })).toBe(200);
    t.cleanup();
    const bare = await setup("admin", false);
    expect(await bare.send()).toBe(503);
  });

  test("is shown as text, and downloaded by owner or admin only, each time in the audit log", async () => {
    const t = await setup();
    await t.send();
    const page = await t.browser.get(`/training/${SUB}`);
    expect(page.text).toContain("Answer &lt;b&gt;faster&lt;/b&gt;");
    expect(page.text).toContain("Front Desk, Writer");
    const got = await t.browser.get(`/training/${SUB}/package`);
    expect(got.text).toBe(PACKAGE);
    expect(got.response.headers.get("content-disposition")).toBe(
      'attachment; filename="training-demo-shop.json"',
    );
    const log = await readAudit(t.sql, 100, 0);
    expect(JSON.stringify(log)).toContain("training.download");
    expect(JSON.stringify(log)).not.toContain("faster");
  });

  test("support and read-only see the order, and can neither download nor change it", async () => {
    for (const role of ["support", "read-only"] as const) {
      const t = await setup(role);
      await t.send();
      const page = await t.browser.get(`/training/${SUB}`);
      expect(page.status).toBe(200);
      expect(page.text).not.toContain("/package");
      expect((await t.browser.get(`/training/${SUB}/package`)).status).toBe(
        403,
      );
      expect(
        (await t.act({ action: "stage", stage: "delivered" })).status,
      ).toBe(403);
      expect((await t.row())?.stage).toBe("received");
      t.cleanup();
    }
  });
});

describe("managing", () => {
  test("the stage is set by hand; the package is deleted for good, and only when sure", async () => {
    const t = await setup();
    await t.send();
    expect((await t.act({ action: "stage", stage: "training" })).status).toBe(
      303,
    );
    expect((await t.row())?.stage).toBe("training");
    expect((await t.act({ action: "stage", stage: "x" })).status).toBe(400);
    expect((await t.act({ action: "delete" })).status).toBe(400);
    expect(t.objects.size).toBe(1);
    expect((await t.act({ action: "delete", sure: "yes" })).status).toBe(303);
    expect(t.objects.size).toBe(0);
    expect(await t.row()).toMatchObject({
      goal: null,
      context: null,
      agent_names: null,
      package_key: null,
      customer_id: "demo-shop",
    });
    expect((await t.browser.get(`/training/${SUB}`)).text).toContain(
      "The package was deleted.",
    );
  });

  test("a week after the subscription ends, the package and its words go; the order stays", async () => {
    const t = await setup();
    await t.send();
    await sweepTraining(t.sql, t.bucket, t.clock.now + 30 * DAY);
    expect(t.objects.size).toBe(1);
    await t.order({ status: "ended" });
    await sweepTraining(t.sql, t.bucket, t.clock.now + 6 * DAY);
    expect(t.objects.size).toBe(1);
    await sweepTraining(t.sql, t.bucket, t.clock.now + 8 * DAY);
    expect(t.objects.size).toBe(0);
    expect(await t.row()).toMatchObject({ goal: null, payment: "ended" });
  });

  test("it goes too when the end was never heard of, with every file of the order, and a failure holds up nobody", async () => {
    const t = await setup();
    await t.send();
    t.objects.set(`training/${SUB}/stray.json`, "x");
    t.objects.set("training/sub_other/kept.json", "x");
    const paidUntil = Date.parse(ORDER.paidUntil);
    await sweepTraining(t.sql, t.bucket, paidUntil + 59 * DAY);
    expect(t.objects.size).toBe(3);
    t.state.down = true;
    await sweepTraining(t.sql, t.bucket, paidUntil + 61 * DAY);
    expect(await t.row()).toMatchObject({ deleted_at: null });
    t.state.down = false;
    await sweepTraining(t.sql, t.bucket, paidUntil + 62 * DAY);
    expect([...t.objects.keys()]).toEqual(["training/sub_other/kept.json"]);
    expect((await t.row())?.goal).toBeNull();
  });

  test("a file whose record was never saved goes with the order", async () => {
    const t = await setup();
    await t.order();
    t.objects.set(`training/${SUB}/unrecorded.json`, "x");
    await t.order({ status: "ended" });
    await sweepTraining(t.sql, t.bucket, t.clock.now + 8 * DAY);
    expect(t.objects.size).toBe(0);
  });
});
