/** "Train your agents" on the check-in Worker: what is paid is decided here, and only then is a package taken. */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { hmacHex } from "./crypto";
import { localD1 } from "./standins";
import { signedText, sodiumKeyPair } from "./test-helpers";
import { createWorker, type Env } from "./worker";

const WEBHOOK = "whsec_test";
const INTAKE = "intake-secret-for-tests-0123456789abcdef";
const INSTALL = "5c6d7e8f-0000-4000-8000-0000000000e1";
const REQUEST = "11111111-2222-4333-8444-555555555555";
const OTHER_REQUEST = "99999999-2222-4333-8444-555555555555";
const trialKeys = sodiumKeyPair();
const PRICES: Record<string, number> = {
  price_one: 1500,
  price_five: 2500,
  price_ten: 5000,
  price_twenty: 10000,
};

async function setUp(more: Record<string, unknown> = {}) {
  const clock = { now: 1_800_000_000 };
  const { d1, db } = localD1(":memory:");
  const env: Env = { DB: d1 };
  const stripeAsked: Array<{ path: string; method: string; body: string }> = [];
  const board: Array<{ path: string; body: Record<string, unknown> }> = [];
  const state = { boardStatus: 200, amount: PRICES as Record<string, number> };
  const worker = createWorker({
    config: () => ({
      trial_public_keys: [trialKeys.public],
      stripe_webhook_secret: WEBHOOK,
      stripe_api_key: "rk_test",
      buy_link_secret: "buy-link-secret-for-tests-0123456789abcdef",
      public_base_url: "https://blackark.example/checkin",
      intake_url: "https://board.example/intake/app",
      intake_secret: INTAKE,
      stripe_buy: {
        training: {
          one: "price_one",
          five: "price_five",
          ten: "price_ten",
          twenty: "price_twenty",
        },
      },
      ...more,
    }),
    now: () => clock.now,
    log: () => undefined,
    fetch: (async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      const body = String(init.body ?? "");
      if (url.host === "board.example") {
        const headers = new Headers(init.headers);
        expect(headers.get("x-ark-signature")).toBe(
          await hmacHex(
            INTAKE,
            `${headers.get("x-ark-time")}.${headers.get("x-ark-nonce")}.${body}`,
          ),
        );
        board.push({ path: url.pathname, body: JSON.parse(body) });
        return Response.json({}, { status: state.boardStatus });
      }
      stripeAsked.push({
        path: url.pathname,
        method: init.method ?? "GET",
        body,
      });
      const price = /^\/v1\/prices\/(.+)$/.exec(url.pathname)?.[1];
      if (price)
        return Response.json({
          id: price,
          active: true,
          currency: "eur",
          unit_amount: state.amount[price],
          recurring: { interval: "month" },
        });
      if (url.pathname === "/v1/checkout/sessions")
        return Response.json({
          id: "cs_test_t1",
          url: "https://checkout.stripe.com/c/pay/cs_test_t1",
        });
      if (url.pathname.startsWith("/v1/subscriptions/"))
        return Response.json({
          id: url.pathname.split("/").pop(),
          cancel_at_period_end: init.method === "POST",
          items: { data: [{ current_period_end: clock.now + 30 * 86400 }] },
        });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch,
  });
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(
      new Request(`https://blackark.uk${path}`, {
        ...init,
        headers: { "cf-connecting-ip": "192.0.2.1", ...(init.headers ?? {}) },
      }),
      env,
    );
  const proofFor = async (customer: string) => {
    const { payload, signature } = await signedText(trialKeys.secret, {
      v: 1,
      customer: { id: customer, name: customer },
      endsAt: "2099-01-01T00:00:00Z",
    });
    return { kind: "profile", profile: payload, signature };
  };
  const ask = async (
    extra: Record<string, unknown> = {},
    who = "demo-shop",
  ) => {
    const response = await call("/checkin/training/", {
      method: "POST",
      body: JSON.stringify({
        customerId: who,
        installId: INSTALL,
        version: "0.1.78",
        proof: await proofFor(who),
        ...extra,
      }),
    });
    return {
      status: response.status,
      // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever came back.
      json: (await response.json().catch(() => null)) as any,
    };
  };
  let events = 0;
  const stripe = async (type: string, object: Record<string, unknown>) => {
    const body = JSON.stringify({
      id: `evt_t${++events}`,
      type,
      data: { object },
    });
    const signature = await hmacHex(WEBHOOK, `${clock.now}.${body}`);
    return call("/checkin/stripe/", {
      method: "POST",
      body,
      headers: { "stripe-signature": `t=${clock.now},v1=${signature}` },
    });
  };
  const meta = (request = REQUEST, over: Record<string, string> = {}) => ({
    kind: "training",
    customer_id: "demo-shop",
    request_id: request,
    agents: "3",
    proven: "1",
    ...over,
  });
  const pay = (
    subscription = "sub_t1",
    metadata: Record<string, string> = meta(),
    over: Record<string, unknown> = {},
  ) =>
    stripe("checkout.session.completed", {
      id: `cs_${subscription}`,
      client_reference_id: "demo-shop",
      payment_status: "paid",
      subscription,
      metadata,
      ...over,
    });
  const sweep = () =>
    worker.scheduled(
      { cron: "17 3 * * *", scheduledTime: clock.now * 1000 },
      env,
    );
  return {
    clock,
    db,
    board,
    stripeAsked,
    state,
    call,
    ask,
    stripe,
    meta,
    pay,
    sweep,
  };
}

const PACKAGE = JSON.stringify({ format: 1, goal: "Απαντήσεις πιο γρήγορα" });
const upload = (request = REQUEST, text = PACKAGE) => ({
  upload: {
    request,
    package: text,
    sha256: createHash("sha256").update(text).digest("hex"),
  },
});

describe("the offer", () => {
  test("the prices and a signed link, only with this customer's proof", async () => {
    const t = await setUp();
    const { status, json } = await t.ask();
    expect(status).toBe(200);
    expect(json.open).toBe(true);
    expect(json.tiers).toEqual([
      { key: "one", upTo: 1, monthlyCents: 1500 },
      { key: "five", upTo: 5, monthlyCents: 2500 },
      { key: "ten", upTo: 10, monthlyCents: 5000 },
      { key: "twenty", upTo: 20, monthlyCents: 10000 },
    ]);
    expect(json.buyUrl).toEndWith("&training=");
    expect((await t.ask({ proof: null })).status).toBe(403);
    expect((await t.ask({ customerId: "demo-clinic" })).status).toBe(403);
  });

  test("nothing is offered until every price is set", async () => {
    const t = await setUp({ stripe_buy: { training: { one: "price_one" } } });
    expect((await t.ask()).json).toEqual({
      open: false,
      tiers: [],
      buyUrl: null,
      orders: [],
    });
  });
});

describe("the payment page", () => {
  const link = async (t: Awaited<ReturnType<typeof setUp>>, end: string) => {
    const { json } = await t.ask();
    return t.call(
      `${String(json.buyUrl).replace("https://blackark.example", "")}${end}`,
    );
  };

  test("takes the cheapest tier that covers the number, and says whose package it is for", async () => {
    for (const [agents, price] of [
      ["1", "price_one"],
      ["2", "price_five"],
      ["5", "price_five"],
      ["6", "price_ten"],
      ["11", "price_twenty"],
      ["20", "price_twenty"],
    ]) {
      const t = await setUp();
      const response = await link(t, `${agents}&request=${REQUEST}`);
      expect(response.status).toBe(303);
      const sent = new URLSearchParams(t.stripeAsked.at(-1)?.body);
      expect(sent.get("line_items[0][price]")).toBe(price as string);
      expect(sent.get("line_items[0][quantity]")).toBe("1");
      expect(sent.get("subscription_data[metadata][request_id]")).toBe(REQUEST);
      expect(sent.get("metadata[kind]")).toBe("training");
    }
  });

  test("refuses a number or a request it does not know, an unsigned link, and a price that drifted", async () => {
    const t = await setUp();
    for (const end of ["0", "21", "3x", "-1"])
      expect((await link(t, `${end}&request=${REQUEST}`)).status).toBe(400);
    expect((await link(t, "3&request=x")).status).toBe(400);
    expect(
      (
        await t.call(
          `/checkin/buy/?customer=demo-shop&training=3&request=${REQUEST}`,
        )
      ).status,
    ).toBe(403);
    t.state.amount = { ...PRICES, price_five: 100 };
    expect((await link(t, `3&request=${REQUEST}`)).status).toBe(503);
  });

  test("opens no second one while one runs", async () => {
    const t = await setUp();
    await t.pay();
    const response = await link(t, `3&request=${OTHER_REQUEST}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("already running");
  });
});

describe("the package", () => {
  test("is not taken before it is paid, whoever asks", async () => {
    const t = await setUp();
    expect((await t.ask(upload())).status).toBe(402);
    // Another customer's payment does not help.
    await t.pay();
    expect((await t.ask(upload(), "demo-clinic")).status).toBe(402);
    expect((await t.ask(upload(OTHER_REQUEST))).status).toBe(402);
    expect(t.board.filter((one) => one.path === "/intake/training")).toEqual(
      [],
    );
  });

  test("goes to the board once it is paid, once, and is never kept here", async () => {
    const t = await setUp();
    expect((await t.pay()).status).toBe(200);
    const { status, json } = await t.ask(upload());
    expect(status).toBe(200);
    expect(json.orders).toEqual([
      {
        request: REQUEST,
        agents: 3,
        status: "active",
        orderedAt: expect.any(String),
        paidUntil: expect.any(String),
        received: true,
      },
    ]);
    await t.ask(upload());
    const got = t.board.filter((one) => one.path === "/intake/training");
    expect(got.length).toBe(1);
    expect(got[0]?.body).toMatchObject({
      kind: "training",
      customerId: "demo-shop",
      subscriptionId: "sub_t1",
      requestId: REQUEST,
      agents: 3,
      package: PACKAGE,
    });
    expect(
      JSON.stringify(t.db.query("SELECT * FROM training_orders").all()),
    ).not.toContain("Απαντήσεις");
    expect(t.db.query("SELECT COUNT(*) AS n FROM board_outbox").get()).toEqual({
      n: 0,
    });
  });

  test("changed on the way is refused; one the board could not take is asked for again", async () => {
    const t = await setUp();
    await t.pay();
    const changed = upload();
    changed.upload.package += " ";
    expect((await t.ask(changed)).status).toBe(400);
    t.state.boardStatus = 503;
    expect((await t.ask(upload())).status).toBe(502);
    expect((await t.ask()).json.orders[0].received).toBe(false);
    t.state.boardStatus = 200;
    expect((await t.ask(upload())).json.orders[0].received).toBe(true);
  });
});

describe("Stripe's notices", () => {
  const row = (t: Awaited<ReturnType<typeof setUp>>) =>
    t.db.query("SELECT status, paid_until FROM training_orders").get() as {
      status: string;
      paid_until: number;
    } | null;

  test("an order counts only paid, from a signed link, for the customer it names", async () => {
    const t = await setUp();
    await t.pay("sub_a", t.meta(), { payment_status: "unpaid" });
    await t.pay("sub_b", t.meta(REQUEST, { proven: "0" }));
    await t.pay("sub_c", t.meta(REQUEST, { customer_id: "demo-clinic" }));
    await t.pay("sub_d", t.meta(REQUEST, { agents: "21" }));
    expect(row(t)).toBeNull();
    // Nor does any of them become a licence.
    expect(t.db.query("SELECT COUNT(*) AS n FROM licenses").get()).toEqual({
      n: 0,
    });
  });

  test("a payment moves the date, a failed one is said, the end ends it, and the board hears each", async () => {
    const t = await setUp();
    await t.pay();
    const sub = {
      subscription: "sub_t1",
      subscription_details: { metadata: t.meta() },
    };
    const until = t.clock.now + 60 * 86400;
    await t.stripe("invoice.paid", {
      ...sub,
      lines: { data: [{ period: { end: until } }] },
    });
    expect(row(t)).toEqual({ status: "active", paid_until: until });
    await t.stripe("invoice.payment_failed", sub);
    expect(row(t)?.status).toBe("past_due");
    expect((await t.ask()).json.orders[0].status).toBe("active");
    await t.stripe("invoice.paid", { ...sub, lines: { data: [] } });
    expect(row(t)?.status).toBe("active");
    await t.stripe("customer.subscription.deleted", {
      id: "sub_t1",
      metadata: t.meta(),
    });
    expect(row(t)?.status).toBe("ended");
    // Late news does not bring it back.
    await t.stripe("invoice.paid", { ...sub, lines: { data: [] } });
    expect(row(t)?.status).toBe("ended");
    expect((await t.ask(upload())).status).toBe(402);
    expect(
      t.board
        .filter((one) => one.path === "/intake/order")
        .map((one) => one.body.status),
    ).toEqual(["active", "active", "past_due", "active", "ended", "ended"]);
  });

  test("cancelling ends it with the paid month, at Stripe first", async () => {
    const t = await setUp();
    await t.pay();
    expect((await t.ask({ cancel: OTHER_REQUEST })).status).toBe(404);
    expect((await t.ask({ cancel: REQUEST }, "demo-clinic")).status).toBe(404);
    const { json } = await t.ask({ cancel: REQUEST });
    expect(json.orders[0].status).toBe("ending");
    expect(t.stripeAsked.at(-1)).toEqual({
      path: "/v1/subscriptions/sub_t1",
      method: "POST",
      body: "cancel_at_period_end=true",
    });
    // Taken up again on the board.
    await t.stripe("customer.subscription.updated", {
      id: "sub_t1",
      status: "active",
      cancel_at_period_end: false,
      metadata: t.meta(),
    });
    expect(row(t)?.status).toBe("active");
  });

  test("an ended one is forgotten after a week", async () => {
    const t = await setUp();
    await t.pay();
    await t.stripe("customer.subscription.deleted", {
      id: "sub_t1",
      metadata: t.meta(),
    });
    t.clock.now += 6 * 86400;
    await t.sweep();
    expect(row(t)?.status).toBe("ended");
    t.clock.now += 2 * 86400;
    await t.sweep();
    expect(row(t)).toBeNull();
  });
});
