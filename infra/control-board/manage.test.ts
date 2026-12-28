import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { readAudit } from "./audit";
import { type CustomerDetail, manageExtension } from "./manage";
import { Browser, type TestBoard, testBoard } from "./test-helpers";

/**
 * Managing every customer from the board (Amgad, 4 Dec 2026). blackark.uk and Stripe are fakes that
 * record what they are sent; blackark.uk signs its answers as checkin/board/ does.
 */
const SECRET = "board-secret-for-tests-0123456789abcdef0";
const BLACKARK = "https://blackark.example/checkin/board/";
const STRIPE = "https://stripe.example";

const DETAIL: CustomerDetail = {
  customerId: "demo-shop",
  licences: [
    {
      subscriptionId: "sub_team_1",
      stripeCustomer: "cus_1",
      plan: "team",
      seats: 2,
      maxAgents: 10,
      addons: ["phone"],
      status: "active",
      held: 0,
      periodEnd: "2027-01-04T10:00:00+00:00",
      validUntil: "2027-01-11T10:00:00Z",
      keySigned: true,
    },
  ],
  phone: {
    balanceMils: 23400,
    state: "ok",
    autoTopup: true,
    autoTopupFailedAt: "2026-12-15T10:00:00Z",
    autoTopupFailure:
      "customer_tax_location_invalid: The location is not recognized.",
    month: { minutes: 42, mils: 5418 },
  },
  ledger: [],
  numbers: [
    {
      subscriptionId: "sub_num_1",
      status: "setting_up",
      number: null,
      orderedAt: "2026-12-04T10:00:00+00:00",
      paidUntil: null,
      tokenSet: false,
      bound: false,
    },
  ],
  servers: [],
  support: [],
  subprofiles: {
    subscriptionId: null,
    paid: 0,
    status: "none",
    free: 0,
    freeSetHere: null,
  },
  boundInstall: null,
  trials: [],
  phoneAddon: {
    mode: "subscription",
    subscriptionId: "sub_addon_t1",
    status: "active",
    startedAt: "2026-12-15T10:00:00+00:00",
  },
};

type Sent = { url: string; method: string; body: string; headers: Headers };

type Invoice = { id: string; payment_intent?: string; amount_paid: number };
const PAID: Invoice = {
  id: "in_1",
  payment_intent: "pi_1",
  amount_paid: 14000,
};

/** While set, what the forwarder answers in place of blackark.uk's own signed answer. */
let unsigned: { status: number; body: string } | null = null;

function fakes(
  invoice: Invoice = PAID,
  blackarkLogs = true,
  interval: "month" | "year" = "month",
) {
  const sent: Sent[] = [];
  const fakeFetch: typeof fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = init?.body ? String(init.body) : "";
    sent.push({ url, method: init?.method ?? "GET", body, headers });
    if (url === BLACKARK) {
      const request = JSON.parse(body) as { action: string };
      if (unsigned && request.action !== "customer")
        return new Response(unsigned.body, { status: unsigned.status });
      const answer = JSON.stringify(
        request.action === "customer"
          ? DETAIL
          : request.action === "stripe.log" && !blackarkLogs
            ? { ok: false, error: "Not logged." }
            : { ok: true, action: request.action },
      );
      const time = String(Math.floor(Date.now() / 1000));
      const nonce = headers.get("x-ark-nonce") ?? "";
      return new Response(answer, {
        headers: {
          "x-ark-time": time,
          "x-ark-signature": createHmac("sha256", SECRET)
            .update(`${time}.${nonce}.${answer}`)
            .digest("hex"),
        },
      });
    }
    if (url.startsWith(`${STRIPE}/v1/invoice_payments`))
      return Response.json({
        data: [{ payment: { type: "payment_intent", payment_intent: "pi_2" } }],
      });
    if (url.startsWith(`${STRIPE}/v1/invoices`))
      return Response.json({ data: [invoice] });
    if (url.startsWith(`${STRIPE}/v1/subscriptions/`) && init?.method === "GET")
      return Response.json({
        items: {
          data: [
            {
              id: "si_1",
              price: { id: "price_tier10", recurring: { interval } },
            },
          ],
        },
      });
    return Response.json({ id: "ok" });
  }) as typeof fetch;
  return { sent, fetch: fakeFetch };
}

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function setup(
  role: "owner" | "support" = "owner",
  invoice: Invoice = PAID,
  blackarkLogs = true,
  interval: "month" | "year" = "month",
) {
  const fake = fakes(invoice, blackarkLogs, interval);
  const t = await testBoard((sql) => [
    manageExtension({
      sql,
      blackark: { url: BLACKARK, secret: SECRET },
      stripe: { key: "rk_test_write", base: STRIPE },
      prices: { price_tier20: "Ark Team 20" },
      fetch: fake.fetch,
    }),
  ]);
  current = t;
  await t.addAccount("amgad", role);
  const browser = t.browser();
  await browser.signIn("amgad", t.code("amgad"));
  return { t, browser, sent: fake.sent };
}

/** The hidden one-time token of the form for an action, as the page rendered it. */
function onceFrom(page: string, action: string): string {
  const form = page
    .split("<form")
    .find((one) => one.includes(`value="${action}"`));
  return /name="once" value="([0-9a-f]{32})"/.exec(form ?? "")?.[1] ?? "";
}

async function act(browser: Browser, fields: Record<string, string>) {
  const page = await browser.get("/customers/demo-shop/manage");
  return browser.post("/customers/demo-shop/act", {
    csrf: Browser.csrfFrom(page.text),
    once: onceFrom(page.text, fields.action ?? ""),
    ...fields,
  });
}

const blackarkCalls = (sent: Sent[]) =>
  sent
    .filter((one) => one.url === BLACKARK)
    .map((one) => JSON.parse(one.body) as Record<string, unknown>);

describe("managing a customer (Amgad, 4 Dec 2026)", () => {
  test("an owner sees the whole record, read signed from blackark.uk, with a form for each action", async () => {
    const { browser, sent } = await setup();
    const page = await browser.get("/customers/demo-shop/manage");
    expect(page.status).toBe(200);
    expect(page.text).toContain("sub_team_1");
    expect(page.text).toContain("needs setting up");
    expect(page.text).toContain('value="blackark.licence.extend"');
    expect(page.text).toContain('value="stripe.refund"');
    expect(page.text).toContain('value="blackark.number.attach"');
    // Security Engineer v0.1.71, F2c: a refused automatic top-up is shown with Stripe's reason.
    expect(page.text).toContain("Automatic top-up last failed");
    expect(page.text).toContain(
      "customer_tax_location_invalid: The location is not recognized.",
    );
    // What the customer's app shows beside its balance (v0.1.83).
    expect(page.text).toContain("Calls this month: 42 min");
    const read = sent.find((one) => one.url === BLACKARK);
    expect(JSON.parse(read?.body ?? "{}")).toMatchObject({
      action: "customer",
      actor: "amgad",
      customerId: "demo-shop",
    });
    expect(read?.headers.get("x-ark-signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  test("an answer that was lost is not called undone; only a pause is", async () => {
    const { browser } = await setup();
    const credit = async () => {
      const done = await act(browser, {
        action: "blackark.phone.credit",
        euros: "5",
        note: "Goodwill",
      });
      const page = done.location ? await browser.get(done.location) : done;
      return page.text;
    };
    try {
      unsigned = { status: 503, body: '{"error":"Updating.","paused":true}' };
      expect(await credit()).toContain("Nothing was changed");
      for (const status of [502, 503]) {
        unsigned = { status, body: '{"error":"No answer."}' };
        const text = await credit();
        expect(text).toContain("It may have been done");
        expect(text).not.toContain("Nothing was changed");
      }
    } finally {
      unsigned = null;
    }
  });

  test("support staff see the record but no action, and cannot post one", async () => {
    const { browser, t, sent } = await setup("support");
    const page = await browser.get("/customers/demo-shop/manage");
    expect(page.text).toContain("sub_team_1");
    expect(page.text).not.toContain('value="stripe.refund"');
    const csrf = Browser.csrfFrom(
      (await browser.get("/customers/demo-shop")).text,
    );
    const posted = await browser.post("/customers/demo-shop/act", {
      csrf,
      action: "stripe.refund",
      target: "sub_team_1",
      sure: "yes",
      note: "test",
    });
    expect(posted.status).toBe(403);
    expect(sent.some((one) => one.url.startsWith(STRIPE))).toBe(false);
    const audit = await readAudit(t.sql, 50, 0);
    expect(
      audit.some(
        (one) =>
          one.action === "manage.stripe.refund" && one.outcome === "refused",
      ),
    ).toBe(true);
  });

  test("an owner sets where the low-balance email goes, for a balance paid by invoice (Eurodiagnosi, 15 Dec 2026)", async () => {
    const { browser, sent } = await setup();
    const done = await act(browser, {
      action: "blackark.phone.contact",
      email: " accounts@clinic.example ",
      country: "gr",
    });
    expect(done.status).toBe(303);
    expect(done.location).toContain("done=");
    const call = blackarkCalls(sent).find(
      (one) => one.action === "phone.contact",
    );
    expect(call).toMatchObject({
      actor: "amgad",
      customerId: "demo-shop",
      email: "accounts@clinic.example",
      country: "GR",
    });
  });

  test("an owner extends a licence: blackark.uk is asked, signed, and the board's audit log says so", async () => {
    const { browser, t, sent } = await setup();
    const done = await act(browser, {
      action: "blackark.licence.extend",
      target: "sub_team_1",
      until: "2027-03-01",
    });
    expect(done.status).toBe(303);
    expect(done.location).toContain("done=");
    const call = sent
      .filter((one) => one.url === BLACKARK)
      .map((one) => JSON.parse(one.body) as Record<string, unknown>)
      .find((one) => one.action === "licence.extend");
    expect(call).toMatchObject({
      actor: "amgad",
      subscriptionId: "sub_team_1",
      until: "2027-03-01T23:59:59+02:00",
    });
    const audit = await readAudit(t.sql, 50, 0);
    expect(
      audit.some(
        (one) =>
          one.action === "manage.blackark.licence.extend" &&
          one.target === "licence:sub_team_1" &&
          one.outcome === "ok",
      ),
    ).toBe(true);
  });

  test("a refund needs 'I am sure' and a reason, then refunds the last payment in Stripe", async () => {
    const { browser, sent } = await setup();
    const unsure = await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Goodwill",
    });
    expect(unsure.location).toContain("error=");
    expect(sent.some((one) => one.url.includes("/v1/refunds"))).toBe(false);
    await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Goodwill for the outage on 3 Dec.",
      euros: "20",
      sure: "yes",
    });
    const refund = sent.find((one) => one.url === `${STRIPE}/v1/refunds`);
    expect(refund?.headers.get("authorization")).toBe("Bearer rk_test_write");
    expect(refund?.headers.get("idempotency-key")).toMatch(/^[0-9a-f]{32}$/);
    const form = new URLSearchParams(refund?.body);
    expect(form.get("payment_intent")).toBe("pi_1");
    expect(form.get("amount")).toBe("2000");
    expect(form.get("metadata[by]")).toBe("amgad");
  });

  test("the phone add-on bought in the app shows, and its own subscription can be cancelled", async () => {
    const { browser, sent } = await setup();
    const page = await browser.get("/customers/demo-shop/manage");
    expect(page.text).toContain("Phone answering add-on");
    expect(page.text).toContain("sub_addon_t1");
    const done = await act(browser, {
      action: "stripe.cancel",
      target: "sub_addon_t1",
      sure: "yes",
    });
    expect(done.location).not.toContain("error=");
    expect(
      sent.some((one) =>
        one.url.startsWith(`${STRIPE}/v1/subscriptions/sub_addon_t1`),
      ),
    ).toBe(true);
  });

  test("a Stripe action on a subscription that is not this customer's is refused, and Stripe is not called", async () => {
    const { browser, sent } = await setup();
    const refused = await act(browser, {
      action: "stripe.cancel_now",
      target: "sub_someone_else",
      sure: "yes",
    });
    expect(refused.location).toContain("error=");
    expect(sent.some((one) => one.url.startsWith(STRIPE))).toBe(false);
  });

  test("moving a subscription to another plan offers only the prices BlackArk set", async () => {
    const { browser, sent } = await setup();
    const odd = await act(browser, {
      action: "stripe.price",
      target: "sub_team_1",
      price: "price_free_forever",
    });
    expect(odd.location).toContain("error=");
    await act(browser, {
      action: "stripe.price",
      target: "sub_team_1",
      price: "price_tier20",
    });
    const change = sent.find(
      (one) => one.url === `${STRIPE}/v1/subscription_items/si_1`,
    );
    expect(new URLSearchParams(change?.body).get("price")).toBe("price_tier20");
  });

  test("a Stripe change is logged at blackark.uk before Stripe is asked, and again with the outcome (SE M1)", async () => {
    const { browser, t, sent } = await setup();
    await act(browser, {
      action: "stripe.cancel",
      target: "sub_team_1",
      sure: "yes",
    });
    const logs = blackarkCalls(sent).filter(
      (one) => one.action === "stripe.log",
    );
    expect(logs.map((one) => one.stage)).toEqual(["asked", "ok"]);
    expect(logs[0]).toMatchObject({
      actor: "amgad",
      customerId: "demo-shop",
      subscriptionId: "sub_team_1",
      stripeAction: "stripe.cancel",
    });
    const asked = sent.findIndex((one) => one.body.includes('"stage":"asked"'));
    const stripe = sent.findIndex(
      (one) => one.url.startsWith(STRIPE) && one.method !== "GET",
    );
    expect(asked).toBeGreaterThanOrEqual(0);
    expect(asked).toBeLessThan(stripe);
    const audit = await readAudit(t.sql, 50, 0);
    expect(
      audit.some((one) => one.action === "manage.stripe.cancel.asked"),
    ).toBe(true);
  });

  test("the same refund form sent twice is taken once: the second is refused before Stripe, and logged as refused (SE L1, re-check)", async () => {
    const { browser, t, sent } = await setup();
    const page = await browser.get("/customers/demo-shop/manage");
    const fields = {
      csrf: Browser.csrfFrom(page.text),
      once: onceFrom(page.text, "stripe.refund"),
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Goodwill for the outage on 3 Dec.",
      sure: "yes",
    };
    await browser.post("/customers/demo-shop/act", fields);
    await browser.post("/customers/demo-shop/act", fields);
    const refunds = sent.filter((one) => one.url === `${STRIPE}/v1/refunds`);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.headers.get("idempotency-key")).toMatch(
      /^[0-9a-f]{32}$/,
    );
    const audit = await readAudit(t.sql, 50, 0);
    const outcomes = audit
      .filter((one) => one.action === "manage.stripe.refund")
      .map((one) => one.outcome)
      .sort();
    expect(outcomes).toEqual(["ok", "refused"]);
  });

  test("a Stripe change from a form without its one-time token is refused", async () => {
    const { browser, sent } = await setup();
    const page = await browser.get("/customers/demo-shop/manage");
    const posted = await browser.post("/customers/demo-shop/act", {
      csrf: Browser.csrfFrom(page.text),
      action: "stripe.cancel",
      target: "sub_team_1",
      sure: "yes",
    });
    expect(posted.location).toContain("error=");
    expect(
      sent.some((one) => one.url.startsWith(STRIPE) && one.method !== "GET"),
    ).toBe(false);
  });

  test("when blackark.uk does not log a Stripe change, Stripe is not asked (SE M1, re-check)", async () => {
    const { browser, sent } = await setup("owner", PAID, false);
    const refused = await act(browser, {
      action: "stripe.cancel_now",
      target: "sub_team_1",
      sure: "yes",
    });
    expect(refused.location).toContain("error=");
    expect(sent.some((one) => one.url.startsWith(STRIPE))).toBe(false);
  });

  test("a refund above what was paid is refused (SE L1)", async () => {
    const { browser, sent } = await setup();
    const refused = await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Too much.",
      euros: "140.01",
      sure: "yes",
    });
    expect(refused.location).toContain("error=");
    expect(sent.some((one) => one.url === `${STRIPE}/v1/refunds`)).toBe(false);
  });

  test("on newer Stripe versions, the refund finds the payment through the invoice's payments (SE L2)", async () => {
    const { browser, sent } = await setup("owner", {
      id: "in_1",
      amount_paid: 14000,
    });
    await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Goodwill.",
      sure: "yes",
    });
    const refund = sent.find((one) => one.url === `${STRIPE}/v1/refunds`);
    expect(new URLSearchParams(refund?.body).get("payment_intent")).toBe(
      "pi_2",
    );
  });

  test("an annual subscription is never refunded: the board refuses before Stripe is asked (Amgad, 1 Dec 2026, #192)", async () => {
    const { browser, sent, t } = await setup("owner", PAID, true, "year");
    const refused = await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "The customer asked.",
      sure: "yes",
    });
    expect(decodeURIComponent(refused.location ?? "")).toContain(
      "annual plan is not refunded",
    );
    expect(sent.some((one) => one.url === `${STRIPE}/v1/refunds`)).toBe(false);
    const audit = await readAudit(t.sql, 50, 0);
    expect(
      audit.some(
        (one) =>
          one.action === "manage.stripe.refund" && one.outcome === "refused",
      ),
    ).toBe(true);
  });

  test("a monthly subscription can still be refunded", async () => {
    const { browser, sent } = await setup("owner", PAID, true, "month");
    await act(browser, {
      action: "stripe.refund",
      target: "sub_team_1",
      note: "Goodwill.",
      sure: "yes",
    });
    expect(sent.some((one) => one.url === `${STRIPE}/v1/refunds`)).toBe(true);
  });

  test("an annual subscription is cancelled only at the end of the paid year, never at once (#192)", async () => {
    const { browser, sent } = await setup("owner", PAID, true, "year");
    const refused = await act(browser, {
      action: "stripe.cancel_now",
      target: "sub_team_1",
      sure: "yes",
    });
    expect(decodeURIComponent(refused.location ?? "")).toContain(
      "end of the paid year",
    );
    expect(sent.some((one) => one.method === "DELETE")).toBe(false);
    await act(browser, {
      action: "stripe.cancel",
      target: "sub_team_1",
      sure: "yes",
    });
    const cancel = sent.find(
      (one) =>
        one.url === `${STRIPE}/v1/subscriptions/sub_team_1` &&
        one.method === "POST",
    );
    expect(new URLSearchParams(cancel?.body).get("cancel_at_period_end")).toBe(
      "true",
    );
  });

  test("the phone numbers and private servers lists are served", async () => {
    const { browser } = await setup();
    expect((await browser.get("/numbers")).status).toBe(200);
    expect((await browser.get("/servers")).status).toBe(200);
  });
});
