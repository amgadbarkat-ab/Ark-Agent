/**
 * BlackArk's licence signer (Move 1; Amgad's yes on 16 Dec 2026, #149): the only place that holds the
 * licence key's private half (LICENCE_SIGNING_KEY, a Worker secret). blackark.uk's check-in asks it
 * for each licence, each renewal, each install's confirmation and each add-on grant, and no longer
 * signs anything itself.
 *
 * IT SIGNS ONLY WHAT IT HAS CHECKED ITSELF (CLAUDE.md, "What customers pay for is decided on
 * BlackArk's side"):
 * - a licence: Stripe says the subscription is active and this customer's, for exactly this plan,
 *   seats, tier and add-ons, and its paid period reaches the end asked for. Or the request carries
 *   the admin token (a trial, or a licence signed by hand): then within limits, and recorded with who
 *   asked and why.
 * - a confirmation for an install: a licence this key, or an old key, signed for this customer that
 *   has not ended, and, when a Stripe subscription stands behind it, Stripe says it is active or a
 *   payment is being retried.
 * - an add-on grant for an install: Stripe says the subscription that pays for it is active (or
 *   retrying) and this customer's.
 *
 * Every request is rate-limited per customer and recorded in `signings` (this Durable Object's
 * SQLite), signed or not. Only blackark.uk's check-in can ask: HMAC-SHA256 of "<time>.<nonce>.<body>"
 * with CALLER_SECRET, as the check-in's export is asked, each nonce once.
 *
 * The formats are exactly the ones blackark.uk signed (lib.php ark_sign_license,
 * ark_sign_confirmation, ark_sign_addons) and the app reads (shared/activation.ts,
 * server/src/trial/activation.ts).
 */
import { boardAllowed, callerRefusal } from "./caller";
import {
  base64UrlToText,
  type SigningKey,
  sameSecret,
  signedBy,
  signingKeyFrom,
  signText,
  textToBase64Url,
  toBase64Url,
} from "./crypto";
import {
  bought,
  ownedBy,
  parsePrices,
  type Session,
  StripeUnreachable,
  type Subscription,
  stripeReader,
  TIERS,
} from "./stripe";
import type { Env, Platform, SqlStorage } from "./types";

/** The add-ons a licence can carry: shared/trial.ts TRIAL_ADDONS (signer.test.ts keeps them equal). */
export const ADDONS = ["phone"];
/** The plans a licence signed by hand may be (as blackark.uk's board/ grants them). */
export const ADMIN_PLANS = ["agent", "team", "enterprise"];

const CUSTOMER = /^[a-z0-9][a-z0-9-]{1,63}$/;
const INSTALL =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** How long Stripe's word on a subscription is kept for a confirmation or an add-on grant. */
const STRIPE_CACHE_MS = 10 * 60_000;
/** When every licence of the old key has had time to be signed again, unless OLD_KEY_OPEN_UNTIL says. */
const OLD_KEY_SETTLED = Date.UTC(2027, 0, 15);
/** Confirmations and add-on grants are kept in the record this long; licences for good. */
const ROUTINE_KEPT_MS = 90 * DAY;

/** "2027-01-01T09:00:00Z", as blackark.uk's ark_now() writes a moment. */
function moment(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function json(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function count(text: string | undefined, fallback: number): number {
  const value = Number.parseInt(text ?? "", 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function refusal(error: Refused): Response {
  return json(error.status, {
    error: error.message,
    ...(error.code ? { code: error.code } : {}),
  });
}

type Row = {
  kind: "licence" | "confirm" | "addons";
  path: "stripe" | "admin" | "licence";
  customer: string;
  subscription?: string | null;
  plan?: string | null;
  seats?: number | null;
  maxAgents?: number | null;
  addons?: string[] | null;
  actor?: string | null;
  reason?: string | null;
};

/** A refusal: recorded, and answered with its status and the reason. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** For blackark.uk to tell refusals apart; most need none. */
    readonly code?: "no_subscription" | "no_plan" | "daily_limit",
  ) {
    super(message);
  }
}

/**
 * What blackark.uk's check-in calls itself when it asks by the admin path with nobody at the board
 * behind it (lib.php ark_licence_evidence): counted and checked apart from a person's word.
 */
const automatic = (actor: string | null | undefined) =>
  actor === "blackark.uk" || Boolean(actor?.startsWith("blackark.uk "));

export function createSigner(options: {
  sql: SqlStorage;
  env: Env;
  platform: Platform;
}) {
  const { sql, env, platform } = options;
  const now = platform.now;

  sql.exec(`CREATE TABLE IF NOT EXISTS signings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    customer TEXT NOT NULL,
    subscription TEXT,
    plan TEXT,
    seats INTEGER,
    max_agents INTEGER,
    addons TEXT,
    valid_until TEXT,
    licence_nonce TEXT,
    actor TEXT,
    reason TEXT,
    outcome TEXT NOT NULL,
    why TEXT
  )`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS signings_customer ON signings (customer, kind, at)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS signings_nonce ON signings (licence_nonce)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS caller_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS stripe_cache (id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL)",
  );

  let signingKey: Promise<SigningKey | null> | null = null;
  const key = () => {
    signingKey ??= signingKeyFrom(env.LICENCE_SIGNING_KEY);
    return signingKey;
  };

  const settled = Date.parse(env.OLD_KEY_OPEN_UNTIL ?? "");
  const oldKeySettled = Number.isFinite(settled) ? settled : OLD_KEY_SETTLED;

  const legacyKeys = (env.LEGACY_PUBLIC_KEYS ?? "")
    .split(/[\s,]+/)
    .filter(Boolean);

  // ---- The record ---------------------------------------------------------------------------

  /**
   * Checks the limit and records the request as pending in one synchronous step: nothing can come
   * between the count and the row (a Durable Object runs one request's SQL at a time, and there is
   * no await here). A request over the limit is recorded as `limited` and refused.
   */
  function admit(row: Row): number {
    const at = now();
    let over = false;
    if (row.path === "admin") {
      // Two counts: what the board's people ask for, and what the check-in re-signs by itself, so
      // neither can use up the other's day.
      const own = automatic(row.actor);
      const today = sql
        .exec<{ actor: string | null }>(
          "SELECT actor FROM signings WHERE path = 'admin' AND at > ? AND outcome IN ('signed', 'pending')",
          at - DAY,
        )
        .toArray()
        .filter((one) => automatic(one.actor) === own);
      over =
        today.length >=
        (own
          ? count(env.LIMIT_RESIGN_PER_DAY, 10)
          : count(env.LIMIT_ADMIN_PER_DAY, 5));
    } else {
      const routine = row.kind !== "licence";
      const [found] = sql
        .exec<{ n: number }>(
          `SELECT COUNT(*) AS n FROM signings WHERE customer = ? AND at > ? AND outcome != 'limited' AND ${
            routine ? "kind IN ('confirm', 'addons')" : "kind = 'licence'"
          }`,
          row.customer,
          at - HOUR,
        )
        .toArray();
      over =
        (found?.n ?? 0) >=
        (routine
          ? count(env.LIMIT_ROUTINE_PER_HOUR, 600)
          : count(env.LIMIT_LICENCE_PER_HOUR, 20));
    }
    const [inserted] = sql
      .exec<{ id: number }>(
        `INSERT INTO signings (at, kind, path, customer, subscription, plan, seats, max_agents, addons, actor, reason, outcome, why)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        at,
        row.kind,
        row.path,
        row.customer,
        row.subscription ?? null,
        row.plan ?? null,
        row.seats ?? null,
        row.maxAgents ?? null,
        row.addons ? row.addons.join(",") : null,
        row.actor ?? null,
        row.reason ?? null,
        over ? "limited" : "pending",
        over ? "Over the rate limit." : null,
      )
      .toArray();
    const id = inserted?.id ?? 0;
    if (row.kind !== "licence" && id % 500 === 0)
      sql.exec(
        "DELETE FROM signings WHERE kind != 'licence' AND at < ?",
        at - ROUTINE_KEPT_MS,
      );
    if (over && row.path === "admin")
      throw new Refused(
        429,
        "The day's limit of licences signed by hand is reached.",
        "daily_limit",
      );
    if (over) throw new Refused(429, "Too many requests for this customer.");
    return id;
  }

  function finish(
    id: number,
    outcome: "signed" | "refused" | "error",
    detail: { why?: string; validUntil?: string; licenceNonce?: string } = {},
  ) {
    sql.exec(
      "UPDATE signings SET outcome = ?, why = ?, valid_until = ?, licence_nonce = ? WHERE id = ?",
      outcome,
      detail.why ?? null,
      detail.validUntil ?? null,
      detail.licenceNonce ?? null,
      id,
    );
  }

  // ---- Stripe ---------------------------------------------------------------------------------

  function stripe() {
    return stripeReader({
      key: env.STRIPE_KEY?.trim() ?? "",
      api: env.STRIPE_API?.trim() || "https://api.stripe.com",
      fetch: platform.fetch,
    });
  }

  /** A subscription, from Stripe, or from what Stripe said in the last 10 minutes when `cached`. */
  async function subscription(
    id: string,
    cached: boolean,
  ): Promise<Subscription | null> {
    if (cached) {
      const [hit] = sql
        .exec<{ body: string }>(
          "SELECT body FROM stripe_cache WHERE id = ? AND at > ?",
          id,
          now() - STRIPE_CACHE_MS,
        )
        .toArray();
      if (hit) return JSON.parse(hit.body) as Subscription | null;
    }
    const found = await stripe().subscription(id);
    sql.exec("DELETE FROM stripe_cache WHERE at < ?", now() - DAY);
    sql.exec(
      "INSERT INTO stripe_cache (id, at, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, body = excluded.body",
      id,
      now(),
      JSON.stringify(found),
    );
    return found;
  }

  async function session(id: unknown): Promise<Session | null> {
    return typeof id === "string" && id ? stripe().session(id) : null;
  }

  /** The subscription, if it is this customer's and in one of these states; otherwise a refusal. */
  async function standing(
    id: unknown,
    customer: string,
    states: string[],
    sessionId: unknown,
    cached: boolean,
  ): Promise<Subscription> {
    if (typeof id !== "string" || !id.startsWith("sub_"))
      throw new Refused(403, "No Stripe subscription named.");
    const sub = await subscription(id, cached);
    if (!sub)
      throw new Refused(
        403,
        "Stripe has no such subscription.",
        "no_subscription",
      );
    if (!states.includes(sub.status))
      throw new Refused(403, `The subscription is ${sub.status || "unknown"}.`);
    const proof = sub.metadataCustomer ? null : await session(sessionId);
    if (!ownedBy(sub, customer, proof))
      throw new Refused(403, "The subscription is not this customer's.");
    return sub;
  }

  // ---- Signing ----------------------------------------------------------------------------------

  async function signPayload(payload: Record<string, unknown>) {
    const signer = await key();
    if (!signer) throw new Refused(503, "The signing key is not set up.");
    const encoded = textToBase64Url(JSON.stringify(payload));
    return `${encoded}.${await signText(signer.key, encoded)}`;
  }

  type LicenceAsk = {
    customer: string;
    plan: string;
    seats: number;
    maxAgents: number | null;
    addons: string[];
    periodEnd: number;
  };

  /** The licence fields of a request, shape-checked; a refusal when any is not one. */
  function licenceFields(body: Record<string, unknown>): LicenceAsk {
    const addons = Array.isArray(body.addons) ? body.addons : [];
    const max = body.maxAgents ?? null;
    if (
      typeof body.plan !== "string" ||
      !/^[a-z]{2,20}$/.test(body.plan) ||
      typeof body.seats !== "number" ||
      !Number.isInteger(body.seats) ||
      body.seats < 1 ||
      body.seats > 10_000 ||
      (max !== null && !TIERS.includes(max as number)) ||
      !addons.every((one) => ADDONS.includes(one as string)) ||
      typeof body.periodEnd !== "number" ||
      !Number.isInteger(body.periodEnd)
    )
      throw new Refused(400, "Not a licence request.");
    return {
      customer: body.customer as string,
      plan: body.plan,
      seats: body.seats,
      maxAgents: max as number | null,
      addons: [...new Set(addons as string[])],
      periodEnd: body.periodEnd,
    };
  }

  async function signLicence(ask: LicenceAsk, id: number) {
    const graceDays = count(env.GRACE_DAYS, 7);
    const validUntil = moment((ask.periodEnd + graceDays * 86400) * 1000);
    if (Date.parse(validUntil) <= now())
      throw new Refused(403, "That licence would already have ended.");
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
    // In exactly blackark.uk's order (lib.php ark_sign_license).
    const payload: Record<string, unknown> = {
      v: 1,
      action: "license",
      customer: ask.customer,
      nonce,
      issuedAt: moment(now()),
      plan: ask.plan,
      seats: ask.seats,
      validUntil,
    };
    if (ask.maxAgents !== null) payload.maxAgents = ask.maxAgents;
    if (ask.addons.length > 0) payload.addons = ask.addons;
    const renew = env.RENEW_URL?.trim();
    if (renew) payload.renewUrl = renew;
    const signed = await signPayload(payload);
    finish(id, "signed", { validUntil, licenceNonce: nonce });
    return json(200, { key: `ARK1-${signed}`, validUntil, nonce });
  }

  async function licence(body: Record<string, unknown>, admin: boolean) {
    const ask = licenceFields(body);
    if (admin) {
      const who = (body.admin ?? {}) as Record<string, unknown>;
      const actor = typeof who.actor === "string" ? who.actor.trim() : "";
      const reason = typeof who.reason === "string" ? who.reason.trim() : "";
      const id = admit({
        kind: "licence",
        path: "admin",
        customer: ask.customer,
        subscription:
          typeof body.subscriptionId === "string" ? body.subscriptionId : null,
        plan: ask.plan,
        seats: ask.seats,
        maxAgents: ask.maxAgents,
        addons: ask.addons,
        actor: actor.slice(0, 80) || null,
        reason: reason.slice(0, 200) || null,
      });
      return run(id, async () => {
        if (!actor || actor.length > 80)
          throw new Refused(403, "Say who asks for a licence signed by hand.");
        if (!ADMIN_PLANS.includes(ask.plan))
          throw new Refused(403, "Not a plan BlackArk signs by hand.");
        if (ask.seats > 500) throw new Refused(403, "At most 500 seats.");
        if (ask.maxAgents !== null && ask.plan !== "team")
          throw new Refused(403, "Only Ark Team has a tier.");
        const latest = now() + count(env.ADMIN_MAX_DAYS, 400) * DAY;
        if (ask.periodEnd * 1000 > latest)
          throw new Refused(
            403,
            "Further ahead than a licence signed by hand may run.",
          );
        return signLicence(ask, id);
      });
    }
    const id = admit({
      kind: "licence",
      path: "stripe",
      customer: ask.customer,
      subscription:
        typeof body.subscriptionId === "string" ? body.subscriptionId : null,
      plan: ask.plan,
      seats: ask.seats,
      maxAgents: ask.maxAgents,
      addons: ask.addons,
    });
    return run(id, async () => {
      const prices = parsePrices(env.STRIPE_PRICES);
      if (!prices) throw new Refused(503, "STRIPE_PRICES is not set up.");
      const sub = await standing(
        body.subscriptionId,
        ask.customer,
        ["active"],
        body.sessionId,
        false,
      );
      const paid = bought(sub, prices);
      if (paid.plan === null)
        throw new Refused(403, "The subscription pays for no plan.", "no_plan");
      if (paid.plan !== ask.plan)
        throw new Refused(403, "Another plan is paid for.");
      if (paid.seats !== ask.seats)
        throw new Refused(403, "Another number of seats is paid for.");
      if (paid.maxAgents !== ask.maxAgents)
        throw new Refused(403, "Another tier is paid for.");
      // The paid period, with an hour's leeway for an invoice line that ends a moment later.
      if (ask.periodEnd > paid.periodEnd + 3600)
        throw new Refused(403, "The paid period ends sooner.");
      const missing = ask.addons.filter((one) => !paid.addons.includes(one));
      const others = Array.isArray(body.addonSubscriptions)
        ? body.addonSubscriptions.slice(0, 5)
        : [];
      for (const other of others) {
        if (missing.length === 0) break;
        const extra = await standing(
          other,
          ask.customer,
          ["active", "past_due"],
          null,
          false,
        );
        for (const addon of bought(extra, prices).addons) {
          const at = missing.indexOf(addon);
          if (at >= 0) missing.splice(at, 1);
        }
      }
      if (missing.length > 0)
        throw new Refused(403, `Nothing pays for: ${missing.join(", ")}.`);
      return signLicence(ask, id);
    });
  }

  /** A licence key, checked: signed by this key or an old one, for this customer, not ended. */
  async function heldLicence(text: unknown, customer: string) {
    const compact = typeof text === "string" ? text.replace(/\s+/g, "") : "";
    const [payload = "", signature = "", extra] = compact
      .replace(/^ARK1-/, "")
      .split(".");
    if (
      !compact.startsWith("ARK1-") ||
      !payload ||
      !signature ||
      extra !== undefined
    )
      throw new Refused(403, "Not a licence key.");
    const signer = await key();
    const trusted = [...(signer ? [signer.publicKey] : []), ...legacyKeys];
    let by: string | null = null;
    for (const one of trusted)
      if (await signedBy(one, payload, signature)) by ??= one;
    if (!by) throw new Refused(403, "The licence key is not BlackArk's.");
    let code: Record<string, unknown>;
    try {
      code = JSON.parse(base64UrlToText(payload) ?? "") as Record<
        string,
        unknown
      >;
    } catch {
      throw new Refused(403, "Not a licence key.");
    }
    if (code.action !== "license" || code.customer !== customer)
      throw new Refused(403, "The licence key is not this customer's.");
    const until = Date.parse(String(code.validUntil));
    if (!(until > now())) throw new Refused(403, "The licence key has ended.");
    return { nonce: String(code.nonce ?? ""), own: by === signer?.publicKey };
  }

  async function confirm(body: Record<string, unknown>) {
    const customer = body.customer as string;
    if (typeof body.installId !== "string" || !INSTALL.test(body.installId))
      throw new Refused(400, "No install id.");
    const installId = body.installId;
    const id = admit({ kind: "confirm", path: "licence", customer });
    return run(id, async () => {
      const held = await heldLicence(body.licence, customer);
      // The subscription behind a licence this Worker signed is its own record's, whatever is asked.
      const [ours] = sql
        .exec<{
          subscription: string | null;
          path: string;
          actor: string | null;
        }>(
          "SELECT subscription, path, actor FROM signings WHERE licence_nonce = ? AND kind = 'licence' AND outcome = 'signed' LIMIT 1",
          held.nonce,
        )
        .toArray();
      // Signed by hand: a person's word stands on its own. One the check-in re-signed by itself is
      // still the subscription's, so Stripe is asked below.
      const byHand = ours?.path === "admin" && !automatic(ours.actor);
      const behind = ours
        ? byHand
          ? null
          : ours.subscription
        : typeof body.subscriptionId === "string"
          ? body.subscriptionId
          : null;
      if (behind?.startsWith("sub_")) {
        if (ours) {
          const sub = await subscription(behind, true);
          // Re-signed because Stripe has no such subscription: that is no reason to stop it now.
          const unknown = !sub && ours.path === "admin";
          if (
            !unknown &&
            (!sub || !["active", "past_due"].includes(sub.status))
          )
            throw new Refused(403, "The subscription is no longer paid.");
        } else
          await standing(
            behind,
            customer,
            ["active", "past_due"],
            body.sessionId,
            true,
          );
      } else if (!ours && !held.own && now() >= oldKeySettled)
        // An old key's licence with no record here and no subscription: blackark.uk re-signs it first
        // (renew/), and the confirmation is for that one. While the change-over runs, one that is
        // still waiting its turn keeps its confirmations.
        throw new Refused(
          403,
          "This old licence has to be signed again first.",
        );
      sql.exec(
        "UPDATE signings SET subscription = ? WHERE id = ?",
        behind ?? null,
        id,
      );
      const signed = await signPayload({
        v: 1,
        action: "confirm",
        customer,
        installId,
        at: moment(now()),
      });
      finish(id, "signed");
      return json(200, { signed });
    });
  }

  async function addons(body: Record<string, unknown>) {
    const customer = body.customer as string;
    if (typeof body.installId !== "string" || !INSTALL.test(body.installId))
      throw new Refused(400, "No install id.");
    const wanted = Array.isArray(body.addons) ? body.addons : [];
    if (
      wanted.length === 0 ||
      !wanted.every((one) => ADDONS.includes(one as string))
    )
      throw new Refused(400, "Not an add-on request.");
    const installId = body.installId;
    const id = admit({
      kind: "addons",
      path: "stripe",
      customer,
      subscription:
        typeof body.subscriptionId === "string" ? body.subscriptionId : null,
      addons: wanted as string[],
    });
    return run(id, async () => {
      const prices = parsePrices(env.STRIPE_PRICES);
      if (!prices) throw new Refused(503, "STRIPE_PRICES is not set up.");
      const sub = await standing(
        body.subscriptionId,
        customer,
        ["active", "past_due"],
        body.sessionId,
        true,
      );
      const paid = bought(sub, prices).addons;
      const missing = (wanted as string[]).filter((one) => !paid.includes(one));
      if (missing.length > 0)
        throw new Refused(403, `Nothing pays for: ${missing.join(", ")}.`);
      const signed = await signPayload({
        v: 1,
        action: "addons",
        customer,
        installId,
        addons: [...new Set(wanted as string[])],
        at: moment(now()),
      });
      finish(id, "signed");
      return json(200, { signed });
    });
  }

  /** Runs a recorded request: a refusal or Stripe's absence is written to its row and answered. */
  async function run(id: number, work: () => Promise<Response>) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof Refused) {
        finish(id, error.status >= 500 ? "error" : "refused", {
          why: error.message,
        });
        return refusal(error);
      }
      if (error instanceof StripeUnreachable) {
        finish(id, "error", { why: error.message });
        return json(503, {
          error: "Stripe could not be asked. Nothing was signed.",
        });
      }
      finish(id, "error", { why: "Unexpected error." });
      throw error;
    }
  }

  // ---- Who may ask ----------------------------------------------------------------------------

  /** Whether the request carries the admin token (a secret of its own, never the caller's). */
  async function isAdmin(request: Request): Promise<boolean> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const admin = env.ADMIN_TOKEN?.trim() ?? "";
    if (!token || admin.length < 32) return false;
    if (await sameSecret(admin, env.CALLER_SECRET?.trim() ?? "")) return false;
    return sameSecret(token, admin);
  }

  async function sign(request: Request): Promise<Response> {
    const secret = env.CALLER_SECRET?.trim() ?? "";
    if (
      secret.length < 32 ||
      !env.STRIPE_KEY?.trim() ||
      !parsePrices(env.STRIPE_PRICES) ||
      !(await key())
    )
      return json(503, {
        error: "The signer is not set up. Nothing was signed.",
      });
    const body = await request.text();
    const why = await callerRefusal(request.headers, body, env, now());
    if (why) return json(403, { error: why });
    const nonce = request.headers.get("x-ark-nonce") ?? "";
    sql.exec("DELETE FROM caller_nonces WHERE at < ?", now() - 15 * 60_000);
    const [seen] = sql
      .exec("SELECT 1 FROM caller_nonces WHERE nonce = ?", nonce)
      .toArray();
    if (seen) return json(409, { error: "This request was already taken." });
    sql.exec(
      "INSERT INTO caller_nonces (nonce, at) VALUES (?, ?)",
      nonce,
      now(),
    );

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return json(400, { error: "Not JSON." });
    }
    if (!parsed || typeof parsed !== "object")
      return json(400, { error: "Not JSON." });
    if (typeof parsed.customer !== "string" || !CUSTOMER.test(parsed.customer))
      return json(400, { error: "No customer." });
    try {
      if (parsed.kind === "licence")
        return await licence(parsed, await isAdmin(request));
      if (parsed.kind === "confirm") return await confirm(parsed);
      if (parsed.kind === "addons") return await addons(parsed);
      return json(400, { error: "Unknown kind." });
    } catch (error) {
      if (error instanceof Refused) return refusal(error);
      throw error;
    }
  }

  // ---- The Control Board's read-only list -----------------------------------------------------

  async function board(): Promise<Response> {
    const signer = await key();
    const licences = sql
      .exec<Record<string, unknown>>(
        `SELECT at, kind, path, customer, subscription, plan, seats, max_agents, addons, valid_until, actor, reason, outcome, why
         FROM signings WHERE kind = 'licence' ORDER BY id DESC LIMIT 200`,
      )
      .toArray()
      .map((row) => ({
        at: new Date(Number(row.at)).toISOString(),
        kind: row.kind,
        path: row.path,
        customer: row.customer,
        subscription: row.subscription ?? null,
        plan: row.plan ?? null,
        seats: row.seats ?? null,
        maxAgents: row.max_agents ?? null,
        addons: row.addons ? String(row.addons).split(",") : [],
        validUntil: row.valid_until
          ? new Date(String(row.valid_until)).toISOString()
          : null,
        actor: row.actor ?? null,
        reason: row.reason ?? null,
        outcome: row.outcome,
        why: row.why ?? null,
      }));
    const routine = sql
      .exec<Record<string, unknown>>(
        `SELECT customer, kind, SUM(outcome = 'signed') AS signed, SUM(outcome != 'signed') AS refused, MAX(at) AS last
         FROM signings WHERE kind != 'licence' AND at > ? GROUP BY customer, kind ORDER BY last DESC LIMIT 500`,
        now() - DAY,
      )
      .toArray()
      .map((row) => ({
        customer: row.customer,
        kind: row.kind,
        signed: Number(row.signed ?? 0),
        refused: Number(row.refused ?? 0),
        lastAt: new Date(Number(row.last)).toISOString(),
      }));
    return json(200, {
      v: 1,
      publicKey: signer?.publicKey ?? null,
      licences,
      routine,
    });
  }

  return {
    async handle(request: Request): Promise<Response> {
      const path = new URL(request.url).pathname;
      if (path === "/sign" && request.method === "POST") return sign(request);
      if (path === "/board/signings" && request.method === "GET")
        return (await boardAllowed(request.headers, env))
          ? board()
          : new Response("Not found.", { status: 404 });
      return new Response("Not found.", { status: 404 });
    },
  };
}
