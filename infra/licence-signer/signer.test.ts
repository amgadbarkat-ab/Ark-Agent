/**
 * The licence signer (Move 1, Amgad's yes on 16 Dec 2026): it signs a licence only for what it has
 * checked itself with Stripe, or for a request carrying the admin token, and every signing is
 * rate-limited per customer and recorded. A licence it signs must be exactly what the app reads.
 */
import { describe, expect, test } from "bun:test";
import {
  readAddonGrant,
  readConfirmation,
} from "../../server/src/trial/activation";
import { readActivationCode } from "../../shared/activation";
import { publicKeyFromBase64, signedByAny } from "../../shared/trial-sign";
import {
  ADMIN_TOKEN,
  BOARD_TOKEN,
  CALLER_SECRET,
  DAY,
  licenceRequest,
  PERIOD_END,
  paidSubscription,
  type Signer,
  START,
  setup,
} from "./harness";

const INSTALL = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

/** The licence as the app takes it: split, shape-checked, and checked against these keys. */
function asTheAppReadsIt(key: unknown, trusted: string[]) {
  const { payload, signature, code } = readActivationCode(String(key));
  return {
    code,
    trusted: signedByAny(trusted.map(publicKeyFromBase64), payload, signature),
  };
}

function signedText(text: unknown, trusted: string[]) {
  const [payload = "", signature = ""] = String(text).split(".");
  return signedByAny(trusted.map(publicKeyFromBase64), payload, signature);
}

async function signings(t: Signer) {
  const answer = await t.get("/board/signings", BOARD_TOKEN);
  return answer.body.licences as Record<string, unknown>[];
}

describe("a licence for a paid Stripe subscription", () => {
  test("is signed with the new key, exactly as the app reads it", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const answer = await t.sign(licenceRequest(sub));
    expect(answer.status).toBe(200);
    const read = asTheAppReadsIt(answer.body.key, [t.key.publicKey]);
    expect(read.trusted).toBe(true);
    expect(asTheAppReadsIt(answer.body.key, [t.legacy.publicKey]).trusted).toBe(
      false,
    );
    expect(read.code).toMatchObject({
      v: 1,
      action: "license",
      customer: "demo-shop",
      plan: "team",
      seats: 2,
      maxAgents: 5,
      // The paid period's end and the 7 days' grace, as blackark.uk signed them.
      validUntil: new Date((PERIOD_END + 7 * 86400) * 1000).toISOString(),
      issuedAt: new Date(START).toISOString(),
      renewUrl: "https://blackark.uk/checkin/renew/",
    });
    expect(answer.body.validUntil).toBe(
      new Date((PERIOD_END + 7 * 86400) * 1000)
        .toISOString()
        .replace(".000Z", "Z"),
    );
    // It asked Stripe itself, with its own read-only key, and changed nothing there.
    expect(t.stripe.asked).toEqual([`/v1/subscriptions/${sub.id}`]);
    expect(t.stripe.state.auth).toEqual(["Bearer rk_test_signer_read_only"]);
    expect(t.stripe.state.methods).toEqual(["GET"]);
  });

  test("each signing is a new key: another nonce, the same paid period", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const first = await t.sign(licenceRequest(sub));
    t.clock.now += 60_000;
    const second = await t.sign(licenceRequest(sub));
    const a = asTheAppReadsIt(first.body.key, [t.key.publicKey]).code;
    const b = asTheAppReadsIt(second.body.key, [t.key.publicKey]).code;
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.action === "license" && a.validUntil).toBe(
      b.action === "license" && b.validUntil,
    );
  });

  test("an add-on item on the subscription is signed with it", async () => {
    const t = setup();
    const sub = paidSubscription(t, "demo-shop", {
      items: [
        { price: "price_team5", quantity: 2, current_period_end: PERIOD_END },
        { price: "price_phone", current_period_end: PERIOD_END },
      ],
    });
    const answer = await t.sign(
      licenceRequest(sub, "demo-shop", { addons: ["phone"] }),
    );
    expect(answer.status).toBe(200);
    expect(
      asTheAppReadsIt(answer.body.key, [t.key.publicKey]).code.addons,
    ).toEqual(["phone"]);
  });

  test("the phone add-on on a subscription of its own, when that one is paid too", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    paidSubscription(t, "demo-shop", {
      id: "sub_addon1",
      metadata: { kind: "phone_addon", customer_id: "demo-shop" },
      items: [{ price: "price_phone", current_period_end: PERIOD_END }],
    });
    const request = licenceRequest(sub, "demo-shop", {
      addons: ["phone"],
      addonSubscriptions: ["sub_addon1"],
    });
    expect((await t.sign(request)).status).toBe(200);
    // Not when that subscription has ended.
    t.stripe.subscriptions.set("sub_addon1", {
      id: "sub_addon1",
      status: "canceled",
      metadata: { customer_id: "demo-shop" },
      items: [{ price: "price_phone" }],
    });
    expect((await t.sign(request)).status).toBe(403);
    // Nor with an add-on nothing pays for.
    expect(
      (await t.sign(licenceRequest(sub, "demo-shop", { addons: ["phone"] })))
        .status,
    ).toBe(403);
  });

  test("the customer is proved by the checkout when the subscription carries no customer id", async () => {
    const t = setup();
    const sub = paidSubscription(t, "demo-clinic", { metadata: {} });
    expect((await t.sign(licenceRequest(sub, "demo-clinic"))).status).toBe(403);
    t.stripe.sessions.set("cs_clinic", {
      id: "cs_clinic",
      client_reference_id: "demo-clinic",
      subscription: sub.id,
    });
    expect(
      (
        await t.sign(
          licenceRequest(sub, "demo-clinic", { sessionId: "cs_clinic" }),
        )
      ).status,
    ).toBe(200);
    // A checkout of another customer, or for another subscription, proves nothing.
    t.stripe.sessions.set("cs_other", {
      id: "cs_other",
      client_reference_id: "demo-shop",
      subscription: sub.id,
    });
    expect(
      (
        await t.sign(
          licenceRequest(sub, "demo-clinic", { sessionId: "cs_other" }),
        )
      ).status,
    ).toBe(403);
  });

  test("a purchase without a customer reference is the Stripe customer's own id, as blackark.uk names it", async () => {
    const t = setup();
    const sub = paidSubscription(t, "x", {
      id: "sub_plain",
      customer: "cus_Ab9Z",
      metadata: {},
    });
    expect((await t.sign(licenceRequest(sub, "stripe-cusab9z"))).status).toBe(
      200,
    );
  });

  test("refused, and recorded, whenever Stripe does not say exactly that", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const refusals: [string, Record<string, unknown>][] = [
      ["another customer", licenceRequest(sub, "demo-other")],
      ["more seats", licenceRequest(sub, "demo-shop", { seats: 3 })],
      ["another tier", licenceRequest(sub, "demo-shop", { maxAgents: 20 })],
      ["another plan", licenceRequest(sub, "demo-shop", { plan: "agent" })],
      [
        "a later end",
        licenceRequest(sub, "demo-shop", { periodEnd: PERIOD_END + 2 * 86400 }),
      ],
      ["no such subscription", licenceRequest({ id: "sub_nothing" })],
      ["no subscription", licenceRequest({ id: "" })],
    ];
    for (const [why, request] of refusals) {
      const answer = await t.sign(request);
      expect(answer.status, why).toBe(403);
      expect(answer.body.key, why).toBeUndefined();
    }
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "canceled" });
    expect((await t.sign(licenceRequest(sub))).status).toBe(403);
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "past_due" });
    expect((await t.sign(licenceRequest(sub))).status).toBe(403);
    const recorded = await signings(t);
    expect(recorded.length).toBe(refusals.length + 2);
    expect(recorded.every((row) => row.outcome === "refused")).toBe(true);
    expect(recorded.every((row) => typeof row.why === "string")).toBe(true);
  });

  test("Stripe unreachable: nothing is signed (fail closed), and it says so", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    t.stripe.state.down = true;
    const answer = await t.sign(licenceRequest(sub));
    expect(answer.status).toBe(503);
    expect(answer.body.key).toBeUndefined();
    expect((await signings(t))[0]?.outcome).toBe("error");
  });
});

describe("who may ask", () => {
  test("only blackark.uk's check-in, with the shared secret, a fresh time and a new nonce", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const request = licenceRequest(sub);
    expect((await t.sign(request, { secret: "x".repeat(40) })).status).toBe(
      403,
    );
    expect(
      (await t.sign(request, { time: Math.floor(START / 1000) - 301 })).status,
    ).toBe(403);
    expect((await t.sign(request, { nonce: "short" })).status).toBe(403);
    const nonce = "a-nonce-used-only-once-1234";
    expect((await t.sign(request, { nonce })).status).toBe(200);
    expect((await t.sign(request, { nonce })).status).toBe(409);
    // Refused before Stripe is asked.
    expect(t.stripe.asked.length).toBe(1);
  });

  test("not set up: it signs nothing", async () => {
    for (const missing of [
      "LICENCE_SIGNING_KEY",
      "STRIPE_KEY",
      "CALLER_SECRET",
      "STRIPE_PRICES",
    ] as const) {
      const t = setup({ [missing]: "" });
      const sub = paidSubscription(t);
      const answer = await t.sign(licenceRequest(sub));
      expect(answer.status, missing).toBe(503);
      expect(answer.body.key, missing).toBeUndefined();
    }
  });

  test("anything but POST /sign, GET /health and the board's list is not found", async () => {
    const t = setup();
    expect((await t.get("/sign")).status).toBe(404);
    expect((await t.get("/")).status).toBe(404);
    expect((await t.get("/board/signings", undefined, "POST")).status).toBe(
      404,
    );
  });

  test("/health says whether it can sign, and its public key, so COO can check the deploy", async () => {
    const t = setup();
    expect((await t.get("/health")).body).toEqual({
      ok: true,
      publicKey: t.key.publicKey,
    });
    expect(
      (await setup({ LICENCE_SIGNING_KEY: "" }).get("/health")).body,
    ).toEqual({ ok: false, publicKey: null });
  });
});

describe("a licence with no Stripe payment (a trial or one signed by hand)", () => {
  const handSigned = {
    kind: "licence",
    customer: "demo-lab",
    plan: "enterprise",
    seats: 3,
    addons: ["phone"],
    periodEnd: Math.floor((START + 60 * DAY) / 1000),
    admin: { actor: "amgad", reason: "Pilot until March" },
  };

  test("needs the admin token, and is recorded with who asked and why", async () => {
    const t = setup();
    expect((await t.sign(handSigned)).status).toBe(403);
    expect(
      (await t.sign(handSigned, { admin: "wrong-token-0123456789abcdef0123" }))
        .status,
    ).toBe(403);
    const answer = await t.sign(handSigned, { admin: ADMIN_TOKEN });
    expect(answer.status).toBe(200);
    const read = asTheAppReadsIt(answer.body.key, [t.key.publicKey]);
    expect(read.trusted).toBe(true);
    expect(read.code).toMatchObject({
      customer: "demo-lab",
      plan: "enterprise",
      seats: 3,
      addons: ["phone"],
    });
    expect(t.stripe.asked).toEqual([]);
    const [row] = await signings(t);
    expect(row).toMatchObject({
      kind: "licence",
      path: "admin",
      customer: "demo-lab",
      actor: "amgad",
      reason: "Pilot until March",
      outcome: "signed",
    });
  });

  test("within limits: a known plan, a near end, and a few a day", async () => {
    const t = setup({ LIMIT_ADMIN_PER_DAY: "2" });
    const far = {
      ...handSigned,
      periodEnd: Math.floor((START + 401 * DAY) / 1000),
    };
    expect((await t.sign(far, { admin: ADMIN_TOKEN })).status).toBe(403);
    expect(
      (
        await t.sign(
          { ...handSigned, plan: "internal" },
          { admin: ADMIN_TOKEN },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await t.sign(
          { ...handSigned, admin: { actor: "" } },
          { admin: ADMIN_TOKEN },
        )
      ).status,
    ).toBe(403);
    expect((await t.sign(handSigned, { admin: ADMIN_TOKEN })).status).toBe(200);
    expect((await t.sign(handSigned, { admin: ADMIN_TOKEN })).status).toBe(200);
    expect((await t.sign(handSigned, { admin: ADMIN_TOKEN })).status).toBe(429);
    t.clock.now += DAY + 1000;
    expect((await t.sign(handSigned, { admin: ADMIN_TOKEN })).status).toBe(200);
  });
});

describe("rate limits", () => {
  test("licences per customer per hour; another customer is not held up", async () => {
    const t = setup({ LIMIT_LICENCE_PER_HOUR: "3" });
    const shop = paidSubscription(t);
    const clinic = paidSubscription(t, "demo-clinic");
    for (let i = 0; i < 3; i++)
      expect((await t.sign(licenceRequest(shop))).status).toBe(200);
    expect((await t.sign(licenceRequest(shop))).status).toBe(429);
    expect((await t.sign(licenceRequest(clinic, "demo-clinic"))).status).toBe(
      200,
    );
    expect((await signings(t)).some((row) => row.outcome === "limited")).toBe(
      true,
    );
    t.clock.now += 3_600_001;
    expect((await t.sign(licenceRequest(shop))).status).toBe(200);
  });
});

describe("BlackArk's confirmation for an install (renew/, every few days)", () => {
  async function licensed(t: Signer) {
    const sub = paidSubscription(t);
    const key = (await t.sign(licenceRequest(sub))).body.key as string;
    return { sub, key };
  }

  test("for a licence it signed from a paid subscription: signed with the new key, as the app reads it", async () => {
    const t = setup();
    const { key } = await licensed(t);
    t.clock.now += 3_600_000;
    const answer = await t.sign({
      kind: "confirm",
      customer: "demo-shop",
      installId: INSTALL,
      licence: key,
    });
    expect(answer.status).toBe(200);
    expect(signedText(answer.body.signed, [t.key.publicKey])).toBe(true);
    const read = readConfirmation(
      String(answer.body.signed).split(".")[0] ?? "",
    );
    expect(read).toEqual({
      customer: "demo-shop",
      installId: INSTALL,
      at: new Date(START + 3_600_000),
    });
  });

  test("not once the subscription is cancelled; still while Stripe retries a payment", async () => {
    const t = setup();
    const { sub, key } = await licensed(t);
    const confirm = {
      kind: "confirm",
      customer: "demo-shop",
      installId: INSTALL,
      licence: key,
    };
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "past_due" });
    expect((await t.sign(confirm)).status).toBe(200);
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "canceled" });
    // Stripe's answer is kept for 10 minutes at most.
    t.clock.now += 10 * 60_000 + 1;
    expect((await t.sign(confirm)).status).toBe(403);
  });

  test("an old-key licence is still confirmed and checked with Stripe, for good (Amgad, 17 Dec 2026)", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const { signText } = await import("../../shared/trial-sign");
    const { encodeBase64Url } = await import("../../shared/trial");
    const payload = encodeBase64Url(
      JSON.stringify({
        v: 1,
        action: "license",
        customer: "demo-shop",
        nonce: "old-key-nonce-1",
        issuedAt: "2026-12-01T00:00:00Z",
        plan: "team",
        seats: 2,
        validUntil: "2027-02-01T00:00:00Z",
      }),
    );
    const old = `ARK1-${payload}.${signText(t.legacy.privateKey, payload)}`;
    const confirm = {
      kind: "confirm",
      customer: "demo-shop",
      installId: INSTALL,
      licence: old,
      subscriptionId: sub.id,
    };
    expect((await t.sign(confirm)).status).toBe(200);
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "canceled" });
    t.clock.now += 11 * 60_000;
    expect((await t.sign(confirm)).status).toBe(403);
  });

  test("never for a licence signed by anyone else, for another customer, or ended", async () => {
    const t = setup();
    const { key } = await licensed(t);
    const stranger = (await import("./harness")).throwawayKey();
    const { signText } = await import("../../shared/trial-sign");
    const payload = key.slice(5).split(".")[0] ?? "";
    const forged = `ARK1-${payload}.${signText(stranger.privateKey, payload)}`;
    const ask = (licence: string, customer = "demo-shop") =>
      t.sign({ kind: "confirm", customer, installId: INSTALL, licence });
    expect((await ask(forged)).status).toBe(403);
    expect((await ask(key, "demo-other")).status).toBe(403);
    expect((await ask("not-a-licence")).status).toBe(403);
    t.clock.now = START + 40 * DAY;
    expect((await ask(key)).status).toBe(403);
  });
});

describe("BlackArk's word that the phone add-on is on, for an install", () => {
  test("signed while its subscription is paid, and not after", async () => {
    const t = setup();
    const sub = paidSubscription(t, "demo-shop", {
      id: "sub_addon2",
      metadata: { kind: "phone_addon", customer_id: "demo-shop" },
      items: [{ price: "price_phone", current_period_end: PERIOD_END }],
    });
    const ask = {
      kind: "addons",
      customer: "demo-shop",
      installId: INSTALL,
      addons: ["phone"],
      subscriptionId: sub.id,
    };
    const answer = await t.sign(ask);
    expect(answer.status).toBe(200);
    expect(signedText(answer.body.signed, [t.key.publicKey])).toBe(true);
    expect(
      readAddonGrant(String(answer.body.signed).split(".")[0] ?? ""),
    ).toEqual({
      customer: "demo-shop",
      installId: INSTALL,
      addons: ["phone"],
      at: new Date(START),
    });
    expect((await t.sign({ ...ask, customer: "demo-other" })).status).toBe(403);
    t.stripe.subscriptions.set(sub.id, { ...sub, status: "canceled" });
    t.clock.now += 11 * 60_000;
    expect((await t.sign(ask)).status).toBe(403);
  });
});

describe("the Control Board's read-only list", () => {
  test("only with BOARD_TOKEN; never a key, a signature or a secret", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    const signed = await t.sign(licenceRequest(sub));
    await t.sign({
      kind: "confirm",
      customer: "demo-shop",
      installId: INSTALL,
      licence: signed.body.key,
    });
    expect((await t.get("/board/signings")).status).toBe(404);
    expect((await t.get("/board/signings", ADMIN_TOKEN)).status).toBe(404);
    expect((await t.get("/board/signings", CALLER_SECRET)).status).toBe(404);
    const answer = await t.get("/board/signings", BOARD_TOKEN);
    expect(answer.status).toBe(200);
    expect(answer.body.v).toBe(1);
    expect(answer.body.publicKey).toBe(t.key.publicKey);
    expect(answer.body.licences).toEqual([
      {
        at: new Date(START).toISOString(),
        kind: "licence",
        path: "stripe",
        customer: "demo-shop",
        subscription: sub.id,
        plan: "team",
        seats: 2,
        maxAgents: 5,
        addons: [],
        validUntil: new Date((PERIOD_END + 7 * 86400) * 1000).toISOString(),
        actor: null,
        reason: null,
        outcome: "signed",
        why: null,
      },
    ]);
    expect(answer.body.routine).toEqual([
      {
        customer: "demo-shop",
        kind: "confirm",
        signed: 1,
        refused: 0,
        lastAt: new Date(START).toISOString(),
      },
    ]);
    const text = JSON.stringify(answer.body);
    expect(text).not.toContain(String(signed.body.key).slice(5, 40));
    expect(text).not.toContain(INSTALL);
  });

  test("a BOARD_TOKEN set to the admin token or the caller's secret opens nothing", async () => {
    expect(
      (
        await setup({ BOARD_TOKEN: ADMIN_TOKEN }).get(
          "/board/signings",
          ADMIN_TOKEN,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await setup({ BOARD_TOKEN: CALLER_SECRET }).get(
          "/board/signings",
          CALLER_SECRET,
        )
      ).status,
    ).toBe(404);
  });

  test("the record survives the object being evicted from memory", async () => {
    const t = setup();
    const sub = paidSubscription(t);
    await t.sign(licenceRequest(sub));
    t.namespace.evict();
    expect((await signings(t)).length).toBe(1);
  });
});
