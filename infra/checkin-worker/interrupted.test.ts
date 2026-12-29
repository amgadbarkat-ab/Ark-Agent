/** What was cut off half-way is done again, once; and a limit is counted and checked in one step. */
import { describe, expect, test } from "bun:test";
import { hmacHex } from "./crypto";
import { Ctx } from "./ctx";
import { phoneCreditBlocks } from "./lib";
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

describe("an automatic top-up", () => {
  /** A customer low on phone time, a charge, and a Stripe that answers as the test says. */
  const setUp = (
    stripe: (path: string, method: string) => unknown,
    // The card Checkout saved is on the subscription, not on the customer.
    subscriptions: () => unknown = () => ({
      data: [{ id: "sub_1", default_payment_method: "pm_saved" }],
    }),
  ) => {
    const { d1, db } = localD1(":memory:");
    const clock = { now: 1_800_000_000 };
    const asked: Array<{
      path: string;
      method: string;
      key: string | null;
      form: URLSearchParams;
    }> = [];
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
      fetch: async (input, init) => {
        const { pathname: path, search } = new URL(input);
        const method = init?.method ?? "GET";
        asked.push({
          path,
          method,
          key: new Headers(init?.headers).get("idempotency-key"),
          form: new URLSearchParams(String(init?.body ?? search)),
        });
        const answer =
          path === "/v1/subscriptions"
            ? await subscriptions()
            : await stripe(path, method);
        // Lost on the way: Stripe may have done it.
        if (answer === null) throw new TypeError("connection reset");
        return Response.json(answer);
      },
    });
    db.exec(
      "INSERT INTO phone_accounts (customer_id, balance_mils, auto_topup, stripe_customer, updated_at) VALUES ('demo-phone', 100, 1, 'cus_1', 'a')",
    );
    db.exec(
      "INSERT INTO licenses (subscription_id, customer_id, status, updated_at) VALUES ('sub_1', 'demo-phone', 'active', 'a')",
    );
    let call = 0;
    const charge = async () => {
      call += 1;
      const body = JSON.stringify({
        action: "charge",
        customerId: "demo-phone",
        callId: `CA${String(call).padStart(32, "0")}`,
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
      // What goes on after the relay has its answer; at most a second, for a Stripe that never answers.
      await Promise.race([
        Promise.allSettled(later.splice(0)),
        new Promise((done) => setTimeout(done, 1000)),
      ]);
    };
    const made = (path: string) =>
      asked.filter((one) => one.path === path && one.method === "POST");
    const account = () =>
      db
        .query(
          "SELECT auto_topup_at IS NOT NULL AS tried, auto_topup_failure AS failure FROM phone_accounts",
        )
        .get() as { tried: number; failure: string | null };
    const open = () =>
      (db.query("SELECT COUNT(*) AS n FROM topup_open").get() as { n: number })
        .n;
    /** What Stripe's message that the invoice is paid does. */
    const credit = () =>
      phoneCreditBlocks(
        new Ctx({
          config: {},
          db: d1,
          caller: { ip: "", secure: true },
          fetch: async () => Response.json({}),
          mailer: { send: async () => undefined },
          now: () => clock.now,
          log: () => undefined,
        } as never),
        "demo-phone",
        "in_1",
        1,
      );
    return { charge, clock, asked, made, account, open, credit };
  };
  const works = (path: string) => ({
    id: path.endsWith("invoiceitems") ? "ii_1" : "in_1",
  });

  test("is an invoice of its own, for one block, on the card saved with the subscription", async () => {
    const t = setUp(works);
    await t.charge();
    const [invoice] = t.made("/v1/invoices");
    // Stripe refuses the two together, and a subscription's invoice takes what else waits on it.
    expect(invoice?.form.has("subscription")).toBe(false);
    expect(invoice?.form.get("pending_invoice_items_behavior")).toBe("exclude");
    const [item] = t.made("/v1/invoiceitems");
    expect(Object.fromEntries(item?.form ?? [])).toEqual({
      customer: "cus_1",
      invoice: "in_1",
      "pricing[price]": "price_block",
    });
    const [pay] = t.made("/v1/invoices/in_1/pay");
    expect(pay?.form.get("payment_method")).toBe("pm_saved");
    // The subscriptions of the customer who is charged, whatever licence the account holds.
    const read = t.asked.find((one) => one.path === "/v1/subscriptions");
    expect(read?.form.get("customer")).toBe("cus_1");
  });

  test("without a card on any subscription leaves the choice to the customer's own", async () => {
    const t = setUp(works, () => ({
      data: [{ id: "sub_1", default_payment_method: null }],
    }));
    await t.charge();
    const [pay] = t.made("/v1/invoices/in_1/pay");
    expect(pay?.form.has("payment_method")).toBe(false);
  });

  test("waits when Stripe does not say which card: noted, and nothing made", async () => {
    for (const refusal of [null, { error: { code: "api_error" } }]) {
      let reachable = false;
      const t = setUp(works, () =>
        reachable
          ? { data: [{ id: "sub_1", default_payment_method: "pm_saved" }] }
          : refusal,
      );
      await t.charge();
      expect(t.made("/v1/invoices").length).toBe(0);
      expect(t.account().tried).toBe(1);
      expect(t.account().failure).not.toBeNull();
      reachable = true;
      t.clock.now += 700;
      await t.charge();
      expect(t.made("/v1/invoices/in_1/pay").length).toBe(1);
      expect(t.account().failure).toBeNull();
    }
  });

  // The payment went through, its answer was lost, and Stripe's message of it is late.
  test("taken up again is never a second one, whatever Stripe says of the card then", async () => {
    for (const second of [
      { data: [{ id: "sub_1", default_payment_method: "pm_other" }] },
      { error: { code: "api_error" } },
      null,
    ]) {
      let invoices = 0;
      const byKey = new Map<string, string>();
      let paid = false;
      let first = true;
      const t = setUp(
        (path, method) => {
          if (path === "/v1/invoices") {
            const key = t.asked.at(-1)?.key as string;
            if (!byKey.has(key)) byKey.set(key, `in_${++invoices}`);
            return { id: byKey.get(key) };
          }
          if (path.endsWith("/pay")) {
            if (paid) return { error: { message: "Invoice is already paid" } };
            paid = true;
            return null;
          }
          if (method === "GET") return { id: "in_1", status: "paid" };
          return works(path);
        },
        () =>
          first
            ? { data: [{ id: "sub_1", default_payment_method: "pm_saved" }] }
            : second,
      );
      await t.charge();
      first = false;
      t.clock.now += 700;
      await t.charge();
      expect(invoices).toBe(1);
      if (second !== null && "data" in second) {
        // Paid is paid: no failure on the board, and no email that nothing was charged.
        expect(t.account()).toEqual({ tried: 1, failure: null });
        expect(t.open()).toBe(0);
      }
    }
  });

  test("that was cut off starts again, and asks Stripe for the same thing", async () => {
    let reachable = false;
    // The Worker is taken away while Stripe has the request: no answer, ever.
    const t = setUp((path) =>
      reachable ? works(path) : new Promise(() => undefined),
    );
    // The relay has its answer although Stripe never answers.
    await t.charge();
    expect(t.made("/v1/invoices").length).toBe(1);
    reachable = true;
    t.clock.now += 60;
    await t.charge();
    expect(t.made("/v1/invoices").length).toBe(1);
    t.clock.now += 600;
    await t.charge();
    const [first, second] = t.made("/v1/invoices");
    expect(first?.key).toMatch(/^ark-[0-9a-f]{64}$/);
    expect(second?.key).toBe(first?.key as string);
    expect(t.made("/v1/invoiceitems").length).toBe(1);
    expect(t.made("/v1/invoices/in_1/pay").length).toBe(1);
    // It is with Stripe: nothing is asked for until that is paid.
    t.clock.now += 6000;
    await t.charge();
    expect(t.made("/v1/invoices").length).toBe(2);
  });

  test("whose last answer was lost asks for the same again, not for another", async () => {
    let lost = true;
    const t = setUp((path) =>
      lost && path.endsWith("/finalize") ? null : works(path),
    );
    await t.charge();
    expect(t.account()).toEqual({ tried: 1, failure: null });
    lost = false;
    t.clock.now += 700;
    await t.charge();
    for (const path of ["/v1/invoices", "/v1/invoiceitems"]) {
      const keys = t.made(path).map((one) => one.key);
      expect(keys.length).toBe(2);
      expect(new Set(keys).size).toBe(1);
    }
    expect(t.made("/v1/invoices/in_1/pay").length).toBe(1);
  });

  test("on a card that is refused is shown, and not tried on every call", async () => {
    const t = setUp((path) =>
      path.endsWith("/pay")
        ? { error: { code: "card_declined", message: "Declined." } }
        : works(path),
    );
    await t.charge();
    expect(t.account()).toEqual({
      tried: 1,
      failure: "card_declined: Declined.",
    });
    t.clock.now += 6000;
    await t.charge();
    expect(t.made("/v1/invoices").length).toBe(1);
  });

  test("whose payment arrived is finished, even if the answer to it was lost", async () => {
    const t = setUp((path) => (path.endsWith("/pay") ? null : works(path)));
    await t.charge();
    expect(t.open()).toBe(1);
    await t.credit();
    expect(t.open()).toBe(0);
  });

  test("that Stripe refuses leaves no invoice behind, and is tried again", async () => {
    const t = setUp((path, method) =>
      path.endsWith("/finalize")
        ? { error: { code: "customer_tax_location_invalid", message: "No." } }
        : method === "DELETE"
          ? { id: "in_1", deleted: true }
          : works(path),
    );
    await t.charge();
    expect(t.account()).toEqual({
      tried: 0,
      failure: "customer_tax_location_invalid: No.",
    });
    expect(
      t.asked.filter((one) => one.method === "DELETE").map((one) => one.path),
    ).toEqual(["/v1/invoiceitems/ii_1", "/v1/invoices/in_1"]);
    t.clock.now += 60;
    await t.charge();
    const keys = t.made("/v1/invoices").map((one) => one.key);
    expect(new Set(keys).size).toBe(2);
  });
});

test("sub-profiles bought or ended at Stripe are written down without the app asking", async () => {
  const t = testWorker({ stripe_webhook_secret: WEBHOOK_SECRET });
  const plan = () =>
    t.db.query("SELECT subscription_id, status FROM subprofile_plans").values();
  t.db.exec(
    "INSERT INTO subprofile_plans (customer_id, session_id, updated_at) VALUES ('demo-shop', 'cs_team', 1)",
  );
  const metadata = { kind: "subprofiles", customer_id: "demo-shop" };
  await t.stripe(WEBHOOK_SECRET, {
    id: "evt_bought",
    type: "checkout.session.completed",
    data: { object: { id: "cs_team", subscription: "sub_team", metadata } },
  });
  expect(plan()).toEqual([["sub_team", "none"]]);
  await t.stripe(WEBHOOK_SECRET, {
    id: "evt_ended",
    type: "customer.subscription.deleted",
    data: { object: { id: "sub_team", metadata } },
  });
  expect(plan()).toEqual([["sub_team", "canceled"]]);
});
