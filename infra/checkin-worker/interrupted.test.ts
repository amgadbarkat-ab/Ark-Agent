/** What was cut off half-way is done again, once; and a limit is counted and checked in one step. */
import { describe, expect, test } from "bun:test";
import { hmacHex } from "./crypto";
import { localD1 } from "./standins";
import { testWorker } from "./test-helpers";
import { createWorker } from "./worker";

const RELAY_SECRET = "relay-secret-for-tests-0123456789abcdef";
const WEBHOOK_SECRET = "whsec_test";

const paid = {
  id: "evt_block",
  type: "checkout.session.async_payment_succeeded",
  data: {
    object: {
      id: "cs_test_block",
      client_reference_id: "demo-phone",
      payment_status: "paid",
      metadata: { phone_blocks: "1" },
    },
  },
};

describe("a Stripe event", () => {
  const setUp = () => testWorker({ stripe_webhook_secret: WEBHOOK_SECRET });
  const balance = (t: ReturnType<typeof testWorker>) =>
    t.db
      .query(
        "SELECT balance_mils AS mils FROM phone_accounts WHERE customer_id = 'demo-phone'",
      )
      .get() as { mils: number } | null;

  test("handled once is not handled again", async () => {
    const t = setUp();
    expect((await t.stripe(WEBHOOK_SECRET, paid)).status).toBe(200);
    const again = await t.stripe(WEBHOOK_SECRET, paid);
    expect(again.status).toBe(200);
    expect(await again.text()).toContain("Already taken.");
    expect(balance(t)?.mils).toBe(23400);
    expect(
      t.db.query("SELECT COUNT(*) AS n FROM stripe_events_open").get(),
    ).toEqual({ n: 0 });
  });

  test("being handled is asked for again; one that was cut off is handled then", async () => {
    const t = setUp();
    // Its handling started and stopped without a word: a Worker taken away, not an error.
    t.db.exec(
      `INSERT INTO stripe_events_open (event_id, at) VALUES ('evt_block', ${t.clock.now})`,
    );
    t.clock.now += 60;
    expect((await t.stripe(WEBHOOK_SECRET, paid)).status).toBe(409);
    expect(balance(t)).toBeNull();
    t.clock.now += 120;
    expect((await t.stripe(WEBHOOK_SECRET, paid)).status).toBe(200);
    expect(balance(t)?.mils).toBe(23400);
  });
});

test("an automatic top-up that was cut off starts again, and asks Stripe for the same thing", async () => {
  const { d1, db } = localD1(":memory:");
  const clock = { now: 1_800_000_000 };
  const asked: Array<{ path: string; key: string | null }> = [];
  let reachable = false;
  const later: Promise<unknown>[] = [];
  const worker = createWorker({
    config: () => ({
      relay_secret: RELAY_SECRET,
      stripe_api_key: "rk_test",
      stripe_buy: { block: "price_block" },
    }),
    mailer: () => ({ send: async () => undefined }),
    now: () => clock.now,
    log: () => undefined,
    fetch: async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      asked.push({
        path,
        key: new Headers(init?.headers).get("idempotency-key"),
      });
      // The Worker is taken away while Stripe has the request: no answer, ever.
      if (!reachable) return new Promise<Response>(() => undefined);
      return Response.json({
        id: path.endsWith("invoiceitems") ? "ii_1" : "in_1",
      });
    },
  } as Parameters<typeof createWorker>[0]);
  db.exec(
    "INSERT INTO phone_accounts (customer_id, balance_mils, auto_topup, stripe_customer, updated_at) VALUES ('demo-phone', 100, 1, 'cus_1', 'a')",
  );
  db.exec(
    "INSERT INTO licenses (subscription_id, customer_id, status, updated_at) VALUES ('sub_1', 'demo-phone', 'active', 'a')",
  );
  const charge = async (n: number) => {
    const body = JSON.stringify({
      action: "charge",
      customerId: "demo-phone",
      callId: `CA${String(n).repeat(32)}`,
      parts: [{ kind: "incoming", seconds: 60 }],
    });
    const response = await worker.fetch(
      new Request("https://blackark.uk/checkin/phone/", {
        method: "POST",
        body,
        headers: {
          "cf-connecting-ip": "192.0.2.1",
          "x-ark-time": String(clock.now),
          "x-ark-signature": await hmacHex(
            RELAY_SECRET,
            `${clock.now}.${body}`,
          ),
        },
      }),
      { DB: d1 },
      {
        waitUntil: (work: Promise<unknown>) => void later.push(work),
        passThroughOnException: () => undefined,
      } as never,
    );
    expect(response.status).toBe(200);
    await new Promise((done) => setTimeout(done, 50));
  };
  // The relay has its answer although Stripe never answers.
  await charge(1);
  const items = () => asked.filter((one) => one.path.endsWith("invoiceitems"));
  expect(items().length).toBe(1);
  reachable = true;
  clock.now += 60;
  await charge(2);
  expect(items().length).toBe(1);
  clock.now += 600;
  await charge(3);
  expect(items().length).toBe(2);
  expect(items()[0]?.key).toMatch(/^ark-[0-9a-f]{64}$/);
  expect(items()[1]?.key).toBe(items()[0]?.key as string);
  expect(asked.filter((one) => one.path.endsWith("/invoices")).length).toBe(1);
  // It has its invoice: nothing is asked for until that is paid.
  clock.now += 6000;
  await charge(4);
  expect(items().length).toBe(2);
});
