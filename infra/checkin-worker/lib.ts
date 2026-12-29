/**
 * lib.php on the Worker: what every endpoint shares. Each function keeps the PHP's name in its
 * comment, and does what it did, on D1, with licences signed by the licence signer (signer.ts).
 */
import {
  PHONE_EMAIL_COUNTRIES,
  PHONE_EMAIL_TEXTS,
  SERVER_CATALOGUE,
  type ServerTier,
} from "./catalogue";
import {
  base64url,
  base64urlText,
  blake2b,
  ed25519Verify,
  fromBase64,
  fromBase64url,
  fromUtf8,
  hashEquals,
  hmac,
  hmacHex,
  randomBytes,
  secretbox,
  secretboxOpen,
  sha256Hex,
  toBase64,
  utf8,
} from "./crypto";
import type { Ctx } from "./ctx";
import { sendMail } from "./mail";
import {
  type Form,
  field,
  httpBuildQuery,
  isArray,
  isEmail,
  isInt,
  isoC,
  isoZ,
  jsonDecode,
  phpJson,
  type Row,
  rawurlencode,
  str,
  strtotime,
} from "./php";

/** Ark Team's tiers (v0.1.49): digital employees per seat. */
export const ARK_AGENT_TIERS = [5, 10, 20];
export const ARK_SELFSERVE_DAYS = 7;
export const ARK_PROOF_ENDED_DAYS = 30;
export const ARK_BUY_LINK_SECONDS = 6 * 3600;
export const ARK_KEY_PAGE_SECONDS = 2 * 86400;
export const ARK_ADDON_PAST_DUE_DAYS = 14;

/** ark_now */
export function now(ctx: Ctx): string {
  return isoZ(ctx.time());
}

/** A base64url payload decoded as JSON, or null. */
export function decodePayload(text: unknown): Row | null {
  if (typeof text !== "string") return null;
  const json = base64urlText(text);
  const value = json === null ? null : jsonDecode(json);
  return isArray(value) ? value : null;
}

function keyList(value: unknown): Uint8Array[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : isArray(value)
        ? Object.values(value)
        : [];
  const keys: Uint8Array[] = [];
  for (const one of list) {
    const key = fromBase64(str(one));
    if (key?.length === 32) keys.push(key);
  }
  return keys;
}

/** The trial keys (`trial_public_keys`). */
function trialKeys(ctx: Ctx): Uint8Array[] {
  return keyList(ctx.cfg("trial_public_keys", []));
}

/**
 * ark_licence_public_keys: the keys a BlackArk licence key may be signed with: blackark.uk's own from
 * v0.1.46 (`license_public_key`), the signer's (`signer_public_key`), and any in
 * `license_public_keys`.
 */
export function licenceKeys(ctx: Ctx): Uint8Array[] {
  const all = [
    ...keyList(ctx.cfg("license_public_key", "")),
    ...keyList(ctx.cfg("signer_public_key", "")),
    ...keyList(ctx.cfg("license_public_keys", [])),
  ];
  const seen = new Set<string>();
  return all.filter((key) => {
    const id = toBase64(key);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** ark_licence_key_kind: 'new' (the signer's key), 'old' (another licence key), or null (none). */
export async function licenceKeyKind(
  ctx: Ctx,
  payload: string,
  signature: string,
): Promise<"new" | "old" | null> {
  const bytes = fromBase64url(signature);
  if (bytes?.length !== 64) return null;
  const signer = keyList(ctx.cfg("signer_public_key", ""))[0];
  for (const key of licenceKeys(ctx))
    if (await ed25519Verify(key, bytes, payload))
      return signer && toBase64(key) === toBase64(signer) ? "new" : "old";
  return null;
}

/** ark_signer_signed: the payload of "<payload>.<signature>" when the signer's key signed it. */
async function signerSigned(ctx: Ctx, text: string): Promise<Row | null> {
  const parts = text.split(".");
  const [payload = "", signature = ""] = parts;
  if (
    parts.length !== 2 ||
    (await licenceKeyKind(ctx, payload, signature)) !== "new"
  )
    return null;
  return decodePayload(payload);
}

/** The end of the change-over from the old licence key; `old_key_open_until` moves it. */
const ARK_OLD_KEY_OPEN_UNTIL = "2027-01-15T00:00:00Z";

/** ark_old_licence_ok: whether an old key's licence is proof (v0.1.78). */
async function oldLicenceOk(
  ctx: Ctx,
  signed: string,
  customerId: string,
): Promise<boolean> {
  if (!ctx.signer.on) return true;
  const until = strtotime(
    ctx.text("old_key_open_until", ARK_OLD_KEY_OPEN_UNTIL),
  );
  if (until !== null && ctx.time() < until) return true;
  return Boolean(
    await ctx.db.value(
      "SELECT 1 FROM licenses_issued WHERE license_key = ? AND customer_id = ?",
      `ARK1-${signed}`,
      customerId,
    ),
  );
}

/** The self-serve trial key's public half; null while not set. */
export function selfservePublic(ctx: Ctx): Uint8Array | null {
  const key = fromBase64(ctx.text("selfserve_trial_public_key"));
  return key?.length === 32 ? key : null;
}

async function signedByAny(
  keys: Uint8Array[],
  signature: Uint8Array,
  message: string,
): Promise<boolean> {
  for (const key of keys)
    if (await ed25519Verify(key, signature, message)) return true;
  return false;
}

/** ark_proof_ok: a trial profile signed with a BlackArk trial key, made for this customer. */
export async function proofOk(
  ctx: Ctx,
  proof: unknown,
  customerId: string,
): Promise<boolean> {
  const profile = field(proof, "profile");
  const sig = field(proof, "signature");
  if (!isArray(proof) || typeof profile !== "string" || typeof sig !== "string")
    return false;
  const signature = fromBase64url(sig);
  if (signature === null || signature.length !== 64) return false;
  if (!(await signedByAny(trialKeys(ctx), signature, profile))) return false;
  return field(decodePayload(profile), "customer", "id") === customerId;
}

/** ark_selfserve_shape_ok: team, no add-ons, at most 7 days (+1), dated now. */
export function selfserveShapeOk(code: Row, at: number): boolean {
  const issued =
    typeof code.issuedAt === "string" ? strtotime(code.issuedAt) : null;
  const until = typeof code.until === "string" ? strtotime(code.until) : null;
  const limit = (ARK_SELFSERVE_DAYS + 1) * 86400;
  const addons = code.addons;
  const noAddons =
    addons === undefined ||
    addons === null ||
    addons === false ||
    addons === "" ||
    addons === "0" ||
    addons === 0 ||
    (Array.isArray(addons) && addons.length === 0) ||
    (isArray(addons) &&
      !Array.isArray(addons) &&
      Object.keys(addons).length === 0);
  return (
    code.action === "trial" &&
    code.plan === "team" &&
    noAddons &&
    issued !== null &&
    until !== null &&
    until > issued &&
    until - issued <= limit &&
    issued <= at + 300 &&
    until <= at + limit
  );
}

/** ark_code_ok: an `ARK1-` licence key or trial activation code made for this customer. */
export async function codeOk(
  ctx: Ctx,
  proof: unknown,
  customerId: string,
): Promise<boolean> {
  const payload = field(proof, "payload");
  const sig = field(proof, "signature");
  if (!isArray(proof) || typeof payload !== "string" || typeof sig !== "string")
    return false;
  const code = decodePayload(payload);
  if (code === null || code.customer !== customerId) return false;
  const signature = fromBase64url(sig);
  if (signature === null || signature.length !== 64) return false;
  const action = code.action ?? "";
  if (action !== "license" && action !== "trial") return false;
  if (action === "license") {
    const kind = await licenceKeyKind(ctx, payload, sig);
    if (kind !== null)
      return (
        kind === "new" ||
        (await oldLicenceOk(ctx, `${payload}.${sig}`, customerId))
      );
  } else if (await signedByAny(trialKeys(ctx), signature, payload)) return true;
  const self = selfservePublic(ctx);
  return (
    action === "trial" &&
    self !== null &&
    (await ed25519Verify(self, signature, payload)) &&
    selfserveShapeOk(code, ctx.time())
  );
}

/** ark_install_proof_ok: a profile (kind "profile") or a code (kind "code"), optionally not ended. */
export async function installProofOk(
  ctx: Ctx,
  proof: unknown,
  customerId: string,
  endedDays: number | null = null,
): Promise<boolean> {
  const kind = isArray(proof) ? proof.kind : "";
  const ok =
    kind === "profile"
      ? await proofOk(ctx, proof, customerId)
      : kind === "code"
        ? await codeOk(ctx, proof, customerId)
        : false;
  if (!ok || endedDays === null) return ok;
  const end = proofEnd(proof);
  return end !== null && end + endedDays * 86400 >= ctx.time();
}

/** ark_proof_end */
export function proofEnd(proof: unknown): number | null {
  const kind = isArray(proof) ? proof.kind : "";
  const data = decodePayload(
    kind === "profile" ? field(proof, "profile") : field(proof, "payload"),
  );
  if (data === null) return null;
  const when =
    kind === "profile"
      ? data.endsAt
      : data.action === "license"
        ? data.validUntil
        : data.until;
  return typeof when === "string" ? strtotime(when) : null;
}

/** ark_paid_or_recent */
export async function paidOrRecent(
  ctx: Ctx,
  proof: unknown,
  customerId: string,
): Promise<boolean> {
  if (!(await installProofOk(ctx, proof, customerId))) return false;
  if (await installProofOk(ctx, proof, customerId, ARK_PROOF_ENDED_DAYS))
    return true;
  const paid = await ctx.db.value(
    "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1",
    customerId,
    now(ctx),
  );
  return Boolean(paid);
}

/** ark_paid_now: a licence that runs now, the install's own (its proof, checked) or one on file. */
export async function paidNow(
  ctx: Ctx,
  proof: unknown,
  customerId: string,
): Promise<boolean> {
  if (isArray(proof) && proof.kind === "code") {
    const data = decodePayload(field(proof, "payload"));
    const end = proofEnd(proof);
    if (data?.action === "license" && (end === null || end >= ctx.time()))
      return true;
  }
  return Boolean(
    await ctx.db.value(
      "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1",
      customerId,
      now(ctx),
    ),
  );
}

/** ARK_PASSWORD_MAILS_PER_DAY: the most emails with a password code in a day, to everybody together. */
export const PASSWORD_MAILS_PER_DAY = 500;
/** ARK_PASSWORD_MAILS_KEPT_FOR_PAYING: the last of them, only for customers who pay. */
export const PASSWORD_MAILS_KEPT_FOR_PAYING = 200;

/** ark_request_allowed: a per-hour limit by install id and by keyed address. */
export async function requestAllowed(
  ctx: Ctx,
  kind: string,
  install: string,
  perInstall: number,
  perAddress: number,
): Promise<boolean> {
  const db = ctx.db;
  const at = ctx.time();
  await db.run("DELETE FROM request_log WHERE at < ?", at - 3600);
  const address = await ctx.addressKey();
  const mine = `install:${install}`;
  // Counted and written in one statement: two requests at once cannot both be the last allowed.
  const count = "SELECT COUNT(*) FROM request_log WHERE kind = ? AND who = ?";
  const written = await db.run(
    `INSERT INTO request_log (kind, who, at) SELECT ?, who, ? FROM (SELECT ? AS who UNION ALL SELECT ?)
      WHERE (${count}) < ? AND (${count}) < ?`,
    kind,
    at,
    mine,
    address,
    kind,
    mine,
    perInstall,
    kind,
    address,
    perAddress,
  );
  return written.changes > 0;
}

/** ark_address_allowed */
export function addressAllowed(
  ctx: Ctx,
  kind: string,
  perAddress: number,
): Promise<boolean> {
  return requestAllowed(ctx, kind, "-", Number.MAX_SAFE_INTEGER, perAddress);
}

// ---- Buy links (v0.1.57) ---------------------------------------------------------------------------

export function buyLinkSecret(ctx: Ctx): string | null {
  const secret = ctx.text("buy_link_secret");
  return secret.length >= 32 ? secret : null;
}

export async function buyToken(
  ctx: Ctx,
  customerId: string,
  expires: number,
): Promise<string | null> {
  const secret = buyLinkSecret(ctx);
  return secret === null
    ? null
    : base64url(await hmac(secret, `buy|${customerId}|${expires}`));
}

/** ark_buy_query */
export async function buyQuery(ctx: Ctx, customerId: string): Promise<string> {
  const expires = ctx.time() + ARK_BUY_LINK_SECONDS;
  const token = await buyToken(ctx, customerId, expires);
  const query = `customer=${rawurlencode(customerId)}`;
  return token === null ? query : `${query}&e=${expires}&t=${token}`;
}

/** ark_buy_url */
export async function buyUrl(
  ctx: Ctx,
  customerId: string,
  extra = "",
): Promise<string> {
  return `${ctx.base()}/buy/?${await buyQuery(ctx, customerId)}${extra}`;
}

/** ark_buy_token_ok */
export async function buyTokenOk(
  ctx: Ctx,
  customerId: string,
  expires: unknown,
  token: unknown,
): Promise<boolean> {
  if (
    typeof expires !== "string" ||
    typeof token !== "string" ||
    !/^[0-9]{1,12}$/.test(expires)
  )
    return false;
  const at = Number(expires);
  if (at < ctx.time() || at > ctx.time() + ARK_BUY_LINK_SECONDS + 300)
    return false;
  const want = await buyToken(ctx, customerId, at);
  return want !== null && hashEquals(want, token);
}

/** ark_issued_nonce_ok: the number of a key issued to this customer (v0.1.44 to v0.1.48). */
export async function issuedNonceOk(
  ctx: Ctx,
  customerId: string,
  nonce: string,
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(nonce)) return false;
  const keys = await ctx.db.all<{ license_key: string }>(
    "SELECT license_key FROM licenses_issued WHERE customer_id = ?",
    customerId,
  );
  for (const { license_key } of keys) {
    const code = decodePayload(str(license_key).slice(5).split(".")[0]);
    if (code && typeof code.nonce === "string" && hashEquals(code.nonce, nonce))
      return true;
  }
  return false;
}

/** The payload of an `ARK1-<payload>.<signature>` key, decoded. */
export function keyPayload(key: unknown): Row | null {
  return decodePayload(str(key).slice(5).split(".")[0]);
}

// ---- Pages ---------------------------------------------------------------------------------------

export const ARK_MARK =
  '<svg viewBox="0 0 160 160" aria-hidden="true"><rect width="160" height="160" rx="28" fill="#FF7A1A"/>' +
  '<rect x="34" y="88" width="26" height="42" rx="6" fill="#1A0B03"/><rect x="67" y="64" width="26" height="66" rx="6" fill="#1A0B03"/>' +
  '<rect x="100" y="34" width="26" height="96" rx="6" fill="#1A0B03"/></svg>';

/** ark_page_open */
export function pageOpen(title: string, lang = "el", head = ""): string {
  const esc = (text: string) =>
    text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  return (
    `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">' +
    '<meta name="theme-color" content="#070504">' +
    `<title>${esc(title)}</title>` +
    '<link rel="icon" href="../brand/favicon.ico" sizes="any">' +
    '<link rel="icon" type="image/png" sizes="32x32" href="../brand/favicon-32.png">' +
    '<link rel="icon" type="image/png" sizes="192x192" href="../brand/favicon-192.png">' +
    '<link rel="apple-touch-icon" href="../brand/apple-touch-icon.png">' +
    `<link rel="stylesheet" href="../brand/brand.css">${head}` +
    `</head><body><header class="site"><div class="bar">${ARK_MARK}<span>BlackArk</span></div></header><main>`
  );
}

/** ark_page_close */
export function pageClose(): string {
  return '</main><footer class="site">BlackArk · <a href="https://blackark.uk/">blackark.uk</a></footer></body></html>';
}

// ---- Signing (signer.ts) --------------------------------------------------------------------------

/** How long renew/ re-sends one install's confirmation from the signer before asking again. */
const SIGNER_CONFIRM_KEEP = 3600;
/** An add-on grant must be at most 10 minutes old when the app reads it: asked again after 5. */
const SIGNER_ADDONS_KEEP = 300;

/** The base64url JSON payload and its signature with a key held here, or null when there is none. */
async function signed(
  ctx: Ctx,
  key: "licence" | "selfserve",
  payload: Row,
): Promise<string | null> {
  const encoded = base64url(
    utf8(phpJson(payload, { slashes: true, unicode: true })),
  );
  const signature = await ctx.signer.sign(key, encoded);
  return signature === null ? null : `${encoded}.${signature}`;
}

/**
 * ark_licence_evidence: what the signer needs to check a licence row itself. A row with no Stripe
 * subscription, or an action by a person on the board (`actor`), goes by the admin path.
 */
export async function licenceEvidence(
  ctx: Ctx,
  row: Row,
  actor: string | null = null,
  reason = "",
): Promise<Row> {
  const subscription = str(row.subscription_id ?? "");
  if (actor !== null || !subscription.startsWith("sub_"))
    return {
      subscriptionId: subscription,
      admin: {
        actor: actor ?? "blackark.uk",
        reason:
          reason !== ""
            ? reason
            : "A licence BlackArk granted without a Stripe payment.",
      },
    };
  const evidence: Row = { subscriptionId: subscription };
  if (typeof row.session_id === "string" && row.session_id !== "")
    evidence.sessionId = row.session_id;
  const more = (
    await ctx.db.all<{ subscription_id: string }>(
      "SELECT subscription_id FROM phone_addons WHERE customer_id = ? AND subscription_id IS NOT NULL AND subscription_id != ?",
      str(row.customer_id ?? ""),
      subscription,
    )
  ).map((one) => str(one.subscription_id));
  if (more.length > 0) evidence.addonSubscriptions = more;
  return evidence;
}

export type SignedLicence = {
  key: string;
  valid_until: string;
  /** 'worker' once the licence signer signed it. */
  signer: "worker" | null;
};

/**
 * ark_sign_license: signed by the licence signer when it is set up, otherwise here (the twin test's
 * first steps). `refusal.code` is the signer's own code when it refused with one.
 */
export async function signLicense(
  ctx: Ctx,
  customerId: string,
  plan: string,
  seats: number,
  addons: string[],
  periodEnd: number,
  maxAgents: number | null = null,
  evidence: Row = {},
  refusal: { code: string | null } = { code: null },
): Promise<SignedLicence | null> {
  const tier =
    maxAgents !== null && ARK_AGENT_TIERS.includes(maxAgents)
      ? maxAgents
      : null;
  const graceDays = ctx.num("license_grace_days", 7);
  refusal.code = null;
  if (ctx.signer.on) {
    const asked = [...new Set(addons)];
    const { answer, code } = await ctx.signer.ask(
      "licence",
      {
        customer: customerId,
        plan,
        seats,
        maxAgents: tier,
        addons: asked,
        periodEnd,
        ...evidence,
      },
      evidence.admin !== undefined,
    );
    refusal.code = code;
    if (answer === null) return null;
    const key = typeof answer.key === "string" ? answer.key : "";
    const payload = key.startsWith("ARK1-")
      ? await signerSigned(ctx, key.slice(5))
      : null;
    const got = Array.isArray(payload?.addons) ? payload.addons.map(str) : [];
    const until = payload?.validUntil;
    // Only a key the signer's own key signed, for exactly what was asked: the same tier and add-ons,
    // and no later an end than the period, the grace and a day.
    if (
      payload === null ||
      payload.action !== "license" ||
      payload.customer !== customerId ||
      payload.plan !== plan ||
      payload.seats !== seats ||
      typeof until !== "string" ||
      (payload.maxAgents ?? null) !== tier ||
      got.sort().join() !== asked.sort().join() ||
      (strtotime(until) ?? Number.POSITIVE_INFINITY) >
        periodEnd + 86400 * (graceDays + 1)
    ) {
      ctx.log(
        `ark-signer: the licence it returned for ${customerId} is not what was asked, so it is not kept.`,
      );
      return null;
    }
    return { key, valid_until: until, signer: "worker" };
  }
  const validUntil = isoZ(periodEnd + 86400 * graceDays);
  const payload: Row = {
    v: 1,
    action: "license",
    customer: customerId,
    nonce: base64url(randomBytes(12)),
    issuedAt: now(ctx),
    plan,
    seats,
    validUntil,
  };
  if (tier !== null) payload.maxAgents = tier;
  if (addons.length) payload.addons = [...addons];
  const renew = ctx.text("license_renew_url");
  if (renew !== "") payload.renewUrl = renew;
  const text = await signed(ctx, "licence", payload);
  return text === null
    ? null
    : { key: `ARK1-${text}`, valid_until: validUntil, signer: null };
}

/** A licence row signed again from what it says; the caller stores the result. */
export async function signRow(
  ctx: Ctx,
  row: Row,
  evidence: Row,
  refusal?: { code: string | null },
): Promise<SignedLicence | null> {
  return signLicense(
    ctx,
    str(row.customer_id),
    str(row.plan),
    intOf(row.seats),
    row.addons ? str(row.addons).split(",") : [],
    intOf(row.period_end),
    row.max_agents === null || row.max_agents === undefined
      ? null
      : intOf(row.max_agents),
    evidence,
    refusal,
  );
}

/**
 * ark_signer_resign: a row whose key was signed before the signer, signed again under its key for the
 * same licence, so every install renews onto the new key. Only when Stripe has no such subscription,
 * or it pays for no plan in the price table, does it go by the admin path. When neither signs, asked
 * again an hour later. Returns the row as it now is.
 */
export async function signerResign(ctx: Ctx, row: Row): Promise<Row> {
  if (
    !ctx.signer.on ||
    row.signer === "worker" ||
    typeof row.license_key !== "string" ||
    row.status !== "active" ||
    !row.plan ||
    !row.period_end ||
    intOf(row.signer_retry_at ?? 0) > ctx.time()
  )
    return row;
  const refusal: { code: string | null } = { code: null };
  let again = await signRow(ctx, row, await licenceEvidence(ctx, row), refusal);
  if (
    again === null &&
    (refusal.code === "no_subscription" || refusal.code === "no_plan")
  )
    again = await signRow(
      ctx,
      row,
      await licenceEvidence(
        ctx,
        row,
        "blackark.uk renew/",
        "Re-signed under the new key: the same licence blackark.uk signed before.",
      ),
      refusal,
    );
  const subscription = str(row.subscription_id);
  if (again === null) {
    await ctx.db.run(
      "UPDATE licenses SET signer_retry_at = ? WHERE subscription_id = ?",
      ctx.time() + 3600,
      subscription,
    );
    return row;
  }
  await ctx.db.run(
    "UPDATE licenses SET license_key = ?, valid_until = ?, signer = 'worker', signer_retry_at = NULL, updated_at = ? WHERE subscription_id = ?",
    again.key,
    again.valid_until,
    now(ctx),
    subscription,
  );
  return {
    ...row,
    license_key: again.key,
    valid_until: again.valid_until,
    signer: "worker",
  };
}

/** ark_signer_grant: one install's confirmation or add-on grant, re-sent for `keep` seconds. */
async function signerGrant(
  ctx: Ctx,
  installId: string,
  kind: "confirm" | "addons",
  customerId: string,
  keep: number,
  request: Row,
): Promise<string | null> {
  const kept = await ctx.db.value(
    "SELECT signed FROM signer_grants WHERE install_id = ? AND kind = ? AND customer_id = ? AND at > ?",
    installId,
    kind,
    customerId,
    ctx.time() - keep,
  );
  if (typeof kept === "string") return kept;
  const { answer } = await ctx.signer.ask(kind, request);
  const text = typeof answer?.signed === "string" ? answer.signed : "";
  const payload = await signerSigned(ctx, text);
  if (
    payload === null ||
    payload.action !== kind ||
    payload.customer !== customerId ||
    payload.installId !== installId
  )
    return null;
  await ctx.db.run(
    `INSERT INTO signer_grants (install_id, kind, customer_id, signed, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (install_id, kind) DO UPDATE SET customer_id = excluded.customer_id, signed = excluded.signed, at = excluded.at`,
    installId,
    kind,
    customerId,
    text,
    ctx.time(),
  );
  return text;
}

/** ark_sign_confirmation: for the licence row `licence`, which the signer checks. */
export async function signConfirmation(
  ctx: Ctx,
  customerId: string,
  installId: string,
  licence: Row,
): Promise<string | null> {
  if (ctx.signer.on) {
    if (typeof licence.license_key !== "string") return null;
    const request: Row = {
      customer: customerId,
      installId,
      licence: licence.license_key,
    };
    if (str(licence.subscription_id ?? "").startsWith("sub_"))
      request.subscriptionId = licence.subscription_id;
    if (typeof licence.session_id === "string" && licence.session_id !== "")
      request.sessionId = licence.session_id;
    return signerGrant(
      ctx,
      installId,
      "confirm",
      customerId,
      SIGNER_CONFIRM_KEEP,
      request,
    );
  }
  return signed(ctx, "licence", {
    v: 1,
    action: "confirm",
    customer: customerId,
    installId,
    at: now(ctx),
  });
}

/** ark_sign_addons: `subscription` is the one that pays for the add-on. */
export async function signAddons(
  ctx: Ctx,
  customerId: string,
  installId: string,
  addons: string[],
  subscription: string | null,
): Promise<string | null> {
  if (ctx.signer.on)
    return subscription?.startsWith("sub_")
      ? signerGrant(ctx, installId, "addons", customerId, SIGNER_ADDONS_KEEP, {
          customer: customerId,
          installId,
          addons,
          subscriptionId: subscription,
        })
      : null;
  return signed(ctx, "licence", {
    v: 1,
    action: "addons",
    customer: customerId,
    installId,
    addons,
    at: now(ctx),
  });
}

/** ark_note_licence_key: which key signed the licence an install proved itself with, for the board. */
export async function noteLicenceKey(
  ctx: Ctx,
  installId: string,
  proof: unknown,
): Promise<void> {
  const payload = field(proof, "payload");
  const signature = field(proof, "signature");
  if (
    field(proof, "kind") !== "code" ||
    typeof payload !== "string" ||
    typeof signature !== "string" ||
    decodePayload(payload)?.action !== "license"
  )
    return;
  const kind = await licenceKeyKind(ctx, payload, signature);
  if (kind !== null)
    await ctx.db.run(
      "UPDATE installs SET licence_key = ? WHERE install_id = ?",
      kind,
      installId,
    );
}

/** ark_sign_selfserve_trial */
export async function signSelfserveTrial(
  ctx: Ctx,
  customerId: string,
): Promise<{ code: string; until: string } | null> {
  if (selfservePublic(ctx) === null) return null;
  const at = ctx.time();
  const until = at + ARK_SELFSERVE_DAYS * 86400;
  const text = await signed(ctx, "selfserve", {
    v: 1,
    action: "trial",
    customer: customerId,
    nonce: base64url(randomBytes(16)),
    issuedAt: isoZ(at),
    until: isoZ(until),
    plan: "team",
  });
  return text === null ? null : { code: `ARK1-${text}`, until: isoC(until) };
}

// ---- Licences seen at check-in (16 Dec 2026) -----------------------------------------------------

/** ark_licence_seen */
export async function licenceSeen(
  ctx: Ctx,
  customerId: string,
  payload: string,
): Promise<void> {
  const code = decodePayload(payload);
  const kind = code?.action ?? "";
  if (
    !code ||
    (kind !== "license" && kind !== "trial") ||
    code.customer !== customerId
  )
    return;
  const text = (value: unknown, max: number) =>
    typeof value === "string" && utf8(value).length <= max ? value : null;
  const count = (value: unknown) =>
    isInt(value) && value >= 0 && value <= 100000 ? value : null;
  const rawAddons = code.addons;
  const list = Array.isArray(rawAddons)
    ? rawAddons
    : isArray(rawAddons)
      ? Object.values(rawAddons)
      : rawAddons == null
        ? []
        : [rawAddons];
  const addons = list.filter(
    (a): a is string => typeof a === "string" && /^[a-z0-9_-]{1,32}$/.test(a),
  );
  const until = text(code.validUntil ?? code.until ?? null, 40);
  const at = now(ctx);
  await ctx.db.run(
    `INSERT INTO licences_seen (customer_id, kind, plan, seats, max_agents, addons, valid_until, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (customer_id, kind) DO UPDATE SET plan = excluded.plan, seats = excluded.seats,
       max_agents = excluded.max_agents, addons = excluded.addons, valid_until = excluded.valid_until,
       last_seen = excluded.last_seen`,
    customerId,
    String(kind),
    text(code.plan ?? null, 32),
    count(code.seats ?? null),
    count(code.maxAgents ?? null),
    addons.slice(0, 20).join(","),
    until,
    at,
    at,
  );
}

// ---- Prepaid phone balance (v0.1.47) -----------------------------------------------------------

export const ARK_PHONE_KINDS = ["incoming", "landline", "mobile"] as const;
export type PhoneKind = (typeof ARK_PHONE_KINDS)[number];

export function phoneRates(ctx: Ctx): Record<PhoneKind, number> {
  const rates = ctx.cfg<Record<string, unknown>>("phone_rates_mils", {}) ?? {};
  const rate = (kind: PhoneKind, fallback: number) =>
    rates[kind] === undefined ? fallback : Math.trunc(Number(rates[kind]));
  return {
    incoming: rate("incoming", 129),
    landline: rate("landline", 140),
    mobile: rate("mobile", 193),
  };
}

export function phoneBlockMils(ctx: Ctx): number {
  return ctx.num("phone_block_mils", 23400);
}

function phoneLowMils(ctx: Ctx): number {
  return ctx.num("phone_low_mils", 11580);
}

/** ark_phone_cost */
export function phoneCost(
  ctx: Ctx,
  kind: PhoneKind,
  seconds: number,
): { minutes: number; mils: number } {
  const minutes = seconds > 0 ? Math.floor((seconds + 59) / 60) : 0;
  return { minutes, mils: minutes * (phoneRates(ctx)[kind] ?? 0) };
}

/** ark_phone_state */
export function phoneState(ctx: Ctx, balance: number): "ok" | "low" | "empty" {
  if (balance < phoneRates(ctx).incoming) return "empty";
  return balance <= phoneLowMils(ctx) ? "low" : "ok";
}

export async function phoneBalance(
  ctx: Ctx,
  customerId: string,
): Promise<number> {
  const balance = await ctx.db.value(
    "SELECT balance_mils FROM phone_accounts WHERE customer_id = ?",
    customerId,
  );
  return balance === undefined ? 0 : Number(balance);
}

/**
 * ark_phone_post: one ledger entry, once per reference, never below zero (what a charge cannot
 * cover is written off on the same row). In one D1 batch, so two charges at once cannot both spend
 * the same balance. False when the reference was already taken.
 */
export async function phonePost(
  ctx: Ctx,
  customerId: string,
  ref: string,
  kind: string,
  minutes: number,
  mils: number,
): Promise<boolean> {
  const at = now(ctx);
  const [, inserted] = await ctx.db.batch([
    [
      "INSERT OR IGNORE INTO phone_accounts (customer_id, balance_mils, updated_at) SELECT ?, 0, ? WHERE NOT EXISTS (SELECT 1 FROM phone_ledger WHERE ref = ?)",
      customerId,
      at,
      ref,
    ],
    [
      `INSERT OR IGNORE INTO phone_ledger (customer_id, ref, kind, minutes, mils, written_off_mils, at)
       SELECT ?, ?, ?, ?,
         CASE WHEN ? < 0 THEN MAX(?, -MAX(0, balance_mils)) ELSE ? END,
         CASE WHEN ? < 0 THEN MAX(0, -? - MAX(0, balance_mils)) ELSE 0 END,
         ? FROM phone_accounts WHERE customer_id = ?`,
      customerId,
      ref,
      kind,
      minutes,
      mils,
      mils,
      mils,
      mils,
      mils,
      at,
      customerId,
    ],
    [
      `UPDATE phone_accounts SET balance_mils = balance_mils + (SELECT mils FROM phone_ledger WHERE ref = ?), updated_at = ?
       WHERE customer_id = ? AND changes() = 1`,
      ref,
      at,
      customerId,
    ],
  ]);
  if (!inserted || inserted.changes === 0) return false;
  const row = await ctx.db.first<{ mils: number; written_off_mils: number }>(
    "SELECT mils, written_off_mils FROM phone_ledger WHERE ref = ?",
    ref,
  );
  if (row && Number(row.written_off_mils) > 0)
    ctx.log(
      `ark-phone: ${ref} charged past the balance; ${row.written_off_mils} mils written off`,
    );
  if (mils > 0 && (await phoneBalance(ctx, customerId)) > phoneLowMils(ctx)) {
    await ctx.db.run(
      "UPDATE phone_accounts SET low_notified_at = NULL WHERE customer_id = ?",
      customerId,
    );
  }
  return true;
}

/** ark_phone_credit_blocks */
export async function phoneCreditBlocks(
  ctx: Ctx,
  customerId: string,
  ref: string,
  blocks: number,
): Promise<boolean> {
  const count = Math.max(1, Math.min(10, blocks));
  const minutes =
    count *
    Math.floor(phoneBlockMils(ctx) / Math.max(1, phoneRates(ctx).incoming));
  const credited = await phonePost(
    ctx,
    customerId,
    `stripe:${ref}`,
    "block",
    minutes,
    count * phoneBlockMils(ctx),
  );
  if (credited)
    await ctx.db.batch([
      [
        "UPDATE phone_accounts SET auto_topup_at = NULL WHERE customer_id = ?",
        customerId,
      ],
      ["DELETE FROM topup_open WHERE customer_id = ?", customerId],
    ]);
  return credited;
}

/** ark_phone_topup_url */
export function phoneTopupUrl(ctx: Ctx, customerId: string): string {
  const base = `${ctx.text("buy_url", "https://blackark.uk/checkin/buy/").replace(/\/+$/, "")}/`;
  return `${base}?topup=1&customer=${rawurlencode(customerId)}`;
}

export type PhoneView = {
  customerId: string;
  balanceMils: number;
  state: string;
  minutesLeftAtLeast: number;
  topUpUrl: string;
  rates: Record<PhoneKind, number>;
  /** This month's calls, Greece's month: charged minutes and what was taken for them. */
  month: PhoneSpent;
};

/** Charged minutes, and what the balance paid for them (mils, 1/1000 euro). */
export type PhoneSpent = { minutes: number; mils: number };

/** The first moment of the month it is in Greece now, as the ledger writes its times. */
function greekMonthStart(ctx: Ctx): string {
  const greek = (seconds: number) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Athens",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(seconds * 1000));
  const month = greek(ctx.time()).slice(0, 7);
  const midnight = Date.parse(`${month}-01T00:00:00Z`) / 1000;
  // Greece is two hours ahead of UTC, or three in summer.
  const summer = midnight - 3 * 3600;
  return isoZ(
    greek(summer).startsWith(`${month}-01`) ? summer : midnight - 2 * 3600,
  );
}

const CALL_KINDS = ARK_PHONE_KINDS.map((kind) => `'${kind}'`).join(", ");

/** What the customer's calls took from the balance this month. */
export async function phoneMonth(
  ctx: Ctx,
  customerId: string,
): Promise<PhoneSpent> {
  const row = await ctx.db.first<{ minutes: number; mils: number }>(
    `SELECT COALESCE(SUM(minutes), 0) AS minutes, COALESCE(-SUM(mils), 0) AS mils
     FROM phone_ledger WHERE customer_id = ? AND at >= ? AND kind IN (${CALL_KINDS})`,
    customerId,
    greekMonthStart(ctx),
  );
  return { minutes: intOf(row?.minutes), mils: intOf(row?.mils) };
}

/** Everything one call was charged so far: its own minutes and those it was put through for. */
export async function phoneCall(
  ctx: Ctx,
  customerId: string,
  callId: string,
): Promise<PhoneSpent> {
  const row = await ctx.db.first<{ minutes: number; mils: number }>(
    `SELECT COALESCE(SUM(minutes), 0) AS minutes, COALESCE(-SUM(mils), 0) AS mils
     FROM phone_ledger WHERE customer_id = ? AND ref IN (${ARK_PHONE_KINDS.map(() => "?").join(", ")})`,
    customerId,
    ...ARK_PHONE_KINDS.map((kind) => `call:${callId}:${kind}`),
  );
  return { minutes: intOf(row?.minutes), mils: intOf(row?.mils) };
}

/** ark_phone_view */
export async function phoneView(
  ctx: Ctx,
  customerId: string,
): Promise<PhoneView> {
  const balance = await phoneBalance(ctx, customerId);
  const rates = phoneRates(ctx);
  return {
    customerId,
    balanceMils: balance,
    state: phoneState(ctx, balance),
    minutesLeftAtLeast:
      balance > 0 ? Math.floor(balance / Math.max(1, rates.mobile)) : 0,
    topUpUrl: phoneTopupUrl(ctx, customerId),
    rates,
    month: await phoneMonth(ctx, customerId),
  };
}

/** An automatic top-up started this many seconds ago and not finished was cut off. */
const TOPUP_CUT_OFF = 600;

/** ark_phone_auto_topup */
export async function phoneAutoTopup(
  ctx: Ctx,
  customerId: string,
): Promise<void> {
  const db = ctx.db;
  const row = await db.first<{
    auto_topup: number;
    stripe_customer: string | null;
    auto_topup_at: string | null;
  }>(
    "SELECT auto_topup, stripe_customer, auto_topup_at FROM phone_accounts WHERE customer_id = ?",
    customerId,
  );
  if (!row || !Number(row.auto_topup) || !row.stripe_customer) return;
  // One at a time, until it is paid; one that was cut off is taken up again.
  const cutOff = ctx.time() - TOPUP_CUT_OFF;
  if (
    row.auto_topup_at &&
    !(await db.value(
      "SELECT 1 FROM topup_open WHERE customer_id = ? AND at < ?",
      customerId,
      cutOff,
    ))
  )
    return;
  const block = str(field(ctx.cfg("stripe_buy", {}), "block") ?? "");
  const active = await db.value(
    "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' LIMIT 1",
    customerId,
  );
  if (block === "" || !active) return;
  const [mark] = row.auto_topup_at
    ? await db.batch([
        [
          "UPDATE topup_open SET at = ? WHERE customer_id = ? AND at < ?",
          ctx.time(),
          customerId,
          cutOff,
        ],
      ])
    : await db.batch([
        [
          "UPDATE phone_accounts SET auto_topup_at = ? WHERE customer_id = ? AND auto_topup_at IS NULL",
          now(ctx),
          customerId,
        ],
        [
          "INSERT OR REPLACE INTO topup_open (customer_id, at) SELECT ?, ? WHERE changes() = 1",
          customerId,
          ctx.time(),
        ],
      ]);
  if (!mark || mark.changes === 0) return;
  // Its own occasion at Stripe: started again, it finds what the first start made.
  const before = ctx.stripeOnce;
  ctx.stripeOnce = `topup-${customerId}-${str(
    await db.value(
      "SELECT auto_topup_at FROM phone_accounts WHERE customer_id = ?",
      customerId,
    ),
  )}`;
  try {
    if (await phoneTopupInvoice(ctx, customerId, block, row))
      await db.run("DELETE FROM topup_open WHERE customer_id = ?", customerId);
  } finally {
    ctx.stripeOnce = before;
  }
}

/**
 * The card Checkout saved for this Stripe customer. It is on their subscription, and the top-up is not
 * one of its invoices, so it has to be named. Empty: none there, and the customer's own default card
 * is used. Null: Stripe did not say.
 */
async function phoneTopupCard(
  ctx: Ctx,
  customer: string,
): Promise<string | null> {
  const found = await stripeGet(ctx, "/v1/subscriptions", {
    customer,
    status: "active",
  });
  if (!isArray(found?.data)) return null;
  for (const one of listOf(found.data)) {
    const card = str(field(one, "default_payment_method") ?? "");
    if (card !== "") return card;
  }
  return "";
}

/**
 * The automatic top-up's invoice at Stripe; when it cannot be made, the failure is noted. False: it
 * was made and Stripe's last answer was lost, so the same is asked for again later.
 */
async function phoneTopupInvoice(
  ctx: Ctx,
  customerId: string,
  block: string,
  row: { stripe_customer: string | null },
): Promise<boolean> {
  const db = ctx.db;
  const customer = str(row.stripe_customer);
  const card = await phoneTopupCard(ctx, customer);
  if (card === null) {
    // The occasion stays open: started again, it must find what this start or an earlier one made.
    await db.run(
      "UPDATE phone_accounts SET auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?",
      now(ctx),
      "The saved card could not be read at Stripe.",
      customerId,
    );
    await phoneLowEmail(ctx, customerId, await phoneView(ctx, customerId));
    return false;
  }
  // An empty draft first, then the block on that invoice alone: it bills nothing else that waits at
  // Stripe, and a draft left behind is never charged. Not an invoice of the subscription: that one
  // takes what else waits on it, and Stripe refuses `subscription` beside this `exclude`. The card is
  // named only when it is paid: a second start asks for the same invoice even if the card changed.
  const invoice = await stripeApi(ctx, "/v1/invoices", {
    customer,
    pending_invoice_items_behavior: "exclude",
    auto_advance: "false",
    collection_method: "charge_automatically",
    metadata: {
      kind: "phone_topup",
      customer_id: customerId,
      phone_blocks: "1",
    },
    ...(stripeTax(ctx) ? { automatic_tax: { enabled: "true" } } : {}),
  });
  const id = str(invoice?.id ?? "");
  const draft = /^in_[A-Za-z0-9_]+$/.test(id);
  const item = draft
    ? await stripeApi(ctx, "/v1/invoiceitems", {
        customer,
        invoice: id,
        pricing: { price: block },
      })
    : null;
  const added = item !== null && item.id !== undefined;
  const final = added
    ? await stripeApi(ctx, `/v1/invoices/${id}/finalize`, {})
    : null;
  if (added && final === null) return false;
  if (final === null || final.id === undefined) {
    const reason = stripeFailure(added ? final : draft ? item : invoice);
    ctx.log(
      `ark-phone: automatic top-up for ${customerId} was not created: ${reason}`,
    );
    // The block first: it must not wait at Stripe for the customer's next invoice.
    if (added)
      await stripeApi(
        ctx,
        `/v1/invoiceitems/${rawurlencode(str(item.id))}`,
        {},
        "DELETE",
      );
    if (draft) await stripeApi(ctx, `/v1/invoices/${id}`, {}, "DELETE");
    await db.run(
      "UPDATE phone_accounts SET auto_topup_at = NULL, auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?",
      now(ctx),
      reason,
      customerId,
    );
    await phoneLowEmail(ctx, customerId, await phoneView(ctx, customerId));
    return true;
  }
  await db.run(
    "UPDATE phone_accounts SET auto_topup_failed_at = NULL, auto_topup_failure = NULL WHERE customer_id = ?",
    customerId,
  );
  let paid = await stripeApi(
    ctx,
    `/v1/invoices/${id}/pay`,
    card === "" ? {} : { payment_method: card },
  );
  if (paid !== null && paid.id === undefined) {
    // Refused because an earlier start paid it: then it is paid.
    const known = await stripeGet(ctx, `/v1/invoices/${id}`, {});
    if (known === null || known.status === "paid") paid = known;
  }
  if (paid !== null && paid.id === undefined) {
    // The card was refused: shown on the board, and not tried again on every call. The next block the
    // customer pays switches automatic top-ups on again.
    await db.run(
      "UPDATE phone_accounts SET auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?",
      now(ctx),
      stripeFailure(paid),
      customerId,
    );
    await phoneLowEmail(ctx, customerId, await phoneView(ctx, customerId));
  }
  return paid !== null;
}

/** ark_stripe_failure */
export function stripeFailure(answer: Row | null): string {
  if (answer === null) return "Stripe could not be reached.";
  const error = isArray(answer.error) ? (answer.error as Row) : {};
  const code = str(error.code ?? error.type ?? "unknown");
  const message = str(error.message ?? "no answer");
  return Array.from(`${code}: ${message}`.replace(/\p{C}+/gu, " "))
    .slice(0, 300)
    .join("");
}

/** ark_stripe_tax: VAT worked out by Stripe (on by default; Amgad, 15 Dec 2026, #240). */
export function stripeTax(ctx: Ctx): boolean {
  const value = ctx.cfg<unknown>("stripe_automatic_tax", true);
  return Boolean(value) && value !== "0";
}

/** ark_checkout_form */
export function checkoutForm(ctx: Ctx, form: Form): Form {
  const out: Form = {
    ...form,
    locale: "en",
    billing_address_collection: "required",
  };
  if (stripeTax(ctx)) {
    out.automatic_tax = { enabled: "true" };
    out.tax_id_collection = { enabled: "true" };
    if (out.customer !== undefined)
      out.customer_update = { address: "auto", name: "auto" };
  }
  return out;
}

/** ark_stripe_api: Stripe's API with the restricted key, form-encoded; the answer, or null. */
export async function stripeApi(
  ctx: Ctx,
  path: string,
  form: Form,
  method = "POST",
): Promise<Row | null> {
  const key = ctx.text("stripe_api_key");
  if (key === "") return null;
  const base = ctx
    .text("stripe_api_base", "https://api.stripe.com")
    .replace(/\/+$/, "");
  const body = httpBuildQuery(form);
  // The same request for the same occasion (a Stripe event, a top-up) is done once at Stripe, however
  // often it is sent: handling that was cut off and starts again repeats nothing.
  const once: Record<string, string> =
    method === "POST" && ctx.stripeOnce !== null
      ? {
          "Idempotency-Key": `ark-${await sha256Hex(`${ctx.stripeOnce}\n${path}\n${body}`)}`,
        }
      : {};
  try {
    const response = await ctx.fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
        ...once,
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const decoded = jsonDecode(await response.text());
    return isArray(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/** ark_stripe_get */
export async function stripeGet(
  ctx: Ctx,
  path: string,
  query: Form,
): Promise<Row | null> {
  const key = ctx.text("stripe_api_key");
  if (key === "") return null;
  const base = ctx
    .text("stripe_api_base", "https://api.stripe.com")
    .replace(/\/+$/, "");
  try {
    const response = await ctx.fetch(
      `${base}${path}?${httpBuildQuery(query)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    const decoded = jsonDecode(await response.text());
    return isArray(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

// ---- Phone usage to Stripe's meters (v0.1.49) ------------------------------------------------------

const ARK_METER_EVENTS: Record<string, string> = {
  incoming: "arkagent_phone_minutes_incoming",
  landline: "arkagent_phone_minutes_landline",
  mobile: "arkagent_phone_minutes_mobile",
};

/** ark_meter_queue */
export async function meterQueue(
  ctx: Ctx,
  customerId: string,
  callId: string,
  kind: string,
  minutes: number,
): Promise<void> {
  if (minutes < 1 || !ARK_METER_EVENTS[kind]) return;
  await ctx.db.run(
    "INSERT OR IGNORE INTO meter_events (identifier, customer_id, kind, minutes, at) VALUES (?, ?, ?, ?, ?)",
    `call_${callId}_${kind}`,
    customerId,
    kind,
    minutes,
    ctx.time(),
  );
}

/** ark_meter_customer */
async function meterCustomer(
  ctx: Ctx,
  customerId: string,
): Promise<string | null> {
  let found = str(
    (await ctx.db.value(
      "SELECT stripe_customer FROM licenses WHERE customer_id = ? AND stripe_customer IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
      customerId,
    )) || "",
  );
  if (found === "") {
    found = str(
      (await ctx.db.value(
        "SELECT stripe_customer FROM phone_accounts WHERE customer_id = ? AND stripe_customer IS NOT NULL",
        customerId,
      )) || "",
    );
  }
  return /^cus_[A-Za-z0-9]+$/.test(found) ? found : null;
}

/** ark_meter_flush: sends what waits, oldest first; never throws. */
export async function meterFlush(ctx: Ctx, limit = 20): Promise<number> {
  const key = ctx.text("stripe_meter_key");
  if (key === "") return 0;
  let sent = 0;
  try {
    const waiting = await ctx.db.all<{
      identifier: string;
      customer_id: string;
      kind: string;
      minutes: number;
      at: number;
    }>(
      `SELECT identifier, customer_id, kind, minutes, at FROM meter_events WHERE sent_at IS NULL ORDER BY at, identifier LIMIT ${Math.max(1, limit)}`,
    );
    const base = ctx
      .text("stripe_api_base", "https://api.stripe.com")
      .replace(/\/+$/, "");
    for (const row of waiting) {
      const customer = await meterCustomer(ctx, str(row.customer_id));
      if (customer === null) {
        await ctx.db.run(
          "UPDATE meter_events SET last_error = 'no Stripe customer yet' WHERE identifier = ?",
          row.identifier,
        );
        continue;
      }
      const form: Form = {
        event_name: ARK_METER_EVENTS[row.kind] ?? "",
        payload: { stripe_customer_id: customer, value: String(row.minutes) },
        identifier: str(row.identifier),
        timestamp: String(row.at),
      };
      let status = 0;
      let answer: unknown = null;
      try {
        const response = await ctx.fetch(`${base}/v1/billing/meter_events`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: httpBuildQuery(form),
          signal: AbortSignal.timeout(5_000),
        });
        status = response.status;
        answer = jsonDecode(await response.text());
      } catch {
        status = 0;
      }
      const duplicate =
        status === 400 &&
        /identifier/i.test(str(field(answer, "error", "message") ?? ""));
      if ((status >= 200 && status < 300) || duplicate) {
        await ctx.db.run(
          "UPDATE meter_events SET sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE identifier = ?",
          now(ctx),
          row.identifier,
        );
        sent += 1;
        continue;
      }
      await ctx.db.run(
        "UPDATE meter_events SET attempts = attempts + 1, last_error = ? WHERE identifier = ?",
        status === 0 ? "Stripe not reached" : `Stripe answered ${status}`,
        row.identifier,
      );
      if (status === 0 || status >= 500) break;
    }
  } catch (error) {
    ctx.log(`ark-meter: ${error instanceof Error ? error.message : error}`);
  }
  return sent;
}

// ---- The low-balance email ---------------------------------------------------------------------

/** ark_phone_email_text */
function phoneEmailText(
  ctx: Ctx,
  country: unknown,
): { subject: string; body: string; language: string } {
  const code = str(country).toUpperCase();
  let language = PHONE_EMAIL_COUNTRIES[code];
  if (language === undefined) {
    ctx.log(
      `ark-phone: no approved low-balance email for country '${code}'; sent in English`,
    );
    language = "en";
  }
  return {
    ...(PHONE_EMAIL_TEXTS[language] ??
      (PHONE_EMAIL_TEXTS.en as { subject: string; body: string })),
    language,
  };
}

/** ark_phone_low_email: once per block (again after the next call if it was not sent), only while `phone_low_email` is on. */
export async function phoneLowEmail(
  ctx: Ctx,
  customerId: string,
  view: PhoneView,
): Promise<void> {
  if (!ctx.cfg("phone_low_email", false)) return;
  const row = await ctx.db.first<{
    email: string | null;
    country: string | null;
    low_notified_at: string | null;
  }>(
    "SELECT email, country, low_notified_at FROM phone_accounts WHERE customer_id = ?",
    customerId,
  );
  if (!row || row.low_notified_at || !isEmail(str(row.email))) return;
  const at = now(ctx);
  const mark = await ctx.db.run(
    "UPDATE phone_accounts SET low_notified_at = ? WHERE customer_id = ? AND low_notified_at IS NULL",
    at,
    customerId,
  );
  if (mark.changes === 0) return;
  const text = phoneEmailText(ctx, row.country);
  const body = text.body
    .split("{minutes}")
    .join(String(view.minutesLeftAtLeast))
    .split("{link}")
    .join(view.topUpUrl);
  const sent = await sendMail(
    ctx,
    str(row.email),
    text.subject,
    body,
    text.language,
    customerId,
  );
  // Not sent, so not this block's one email yet: the next call sends it.
  if (!sent)
    await ctx.db.run(
      "UPDATE phone_accounts SET low_notified_at = NULL WHERE customer_id = ? AND low_notified_at = ?",
      customerId,
      at,
    );
}

// ---- Private servers, phone numbers, the phone add-on -------------------------------------------

export function serverCatalogue(): Record<string, ServerTier> {
  return SERVER_CATALOGUE;
}

const PRICE_ID = /^price_[A-Za-z0-9]{1,80}$/;

/** ark_server_prices: the Stripe price ids for one tier, checked against the catalogue. */
export async function serverPrices(
  ctx: Ctx,
  tier: string,
): Promise<{ monthly: string; activation: string | null } | null> {
  const entry = SERVER_CATALOGUE[tier];
  if (!entry) return null;
  const keys = Object.values(entry.lookupKeys);
  const answer = await stripeGet(ctx, "/v1/prices", {
    lookup_keys: keys,
    active: "true",
    limit: 10,
  });
  const found: Record<string, Row> = {};
  for (const price of listOf(field(answer, "data"))) {
    if (isArray(price) && typeof price.lookup_key === "string")
      found[price.lookup_key] = price;
  }
  const want: Array<["monthly" | "activation", number, string]> = [
    ["monthly", entry.monthlyCents, "recurring"],
  ];
  if (entry.activationCents > 0)
    want.push(["activation", entry.activationCents, "one_time"]);
  const ids: { monthly: string; activation: string | null } = {
    monthly: "",
    activation: null,
  };
  for (const [kind, cents, type] of want) {
    const price = found[entry.lookupKeys[kind] ?? ""];
    if (
      price?.active !== true ||
      intOf(price.unit_amount, -1) !== cents ||
      str(price.currency).toLowerCase() !== "eur" ||
      price.type !== type ||
      (type === "recurring" &&
        field(price, "recurring", "interval") !== "month") ||
      !PRICE_ID.test(str(price.id))
    ) {
      ctx.log(
        `ark-server: the Stripe price for ${tier} ${kind} is missing or differs from the catalogue.`,
      );
      return null;
    }
    ids[kind] = str(price.id);
  }
  return ids;
}

/** A list as PHP's (array) cast and foreach saw it: a list's items, an object's values. */
export function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isArray(value)) return Object.values(value);
  return value === undefined || value === null ? [] : [value];
}

/** (int) ($value ?? $fallback) */
export function intOf(value: unknown, fallback = 0): number {
  if (value === undefined || value === null) return fallback;
  const n =
    typeof value === "string" ? Number.parseInt(value, 10) : Number(value);
  return Number.isFinite(n)
    ? Math.trunc(n)
    : typeof value === "boolean"
      ? value
        ? 1
        : 0
      : 0;
}

/** ark_seal_line_token: sealed at rest with a key made from `relay_secret`. */
export function sealLineToken(ctx: Ctx, token: string): string | null {
  const secret = ctx.text("relay_secret");
  if (secret.length < 32) return null;
  const key = blake2b(utf8("ark-phone-number-line-token"), utf8(secret), 32);
  const nonce = randomBytes(24);
  const box = secretbox(utf8(token), nonce, key);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce);
  out.set(box, nonce.length);
  return `s1:${toBase64(out)}`;
}

/** ark_open_line_token */
export function openLineToken(ctx: Ctx, sealed: unknown): string | null {
  const secret = ctx.text("relay_secret");
  if (
    typeof sealed !== "string" ||
    !sealed.startsWith("s1:") ||
    secret.length < 32
  )
    return null;
  const raw = fromBase64(sealed.slice(3));
  if (raw === null || raw.length <= 24) return null;
  const key = blake2b(utf8("ark-phone-number-line-token"), utf8(secret), 32);
  const open = secretboxOpen(raw.subarray(24), raw.subarray(0, 24), key);
  return open === null ? null : fromUtf8(open);
}

/** ark_phone_number_price */
export function phoneNumberPrice(ctx: Ctx): string | null {
  const price = str(field(ctx.cfg("stripe_buy", {}), "number") ?? "");
  return /^price_[A-Za-z0-9_]+$/.test(price) ? price : null;
}

/** ark_phone_number_cents */
export function phoneNumberCents(ctx: Ctx): number | null {
  const cents = ctx.cfg<unknown>("phone_number_monthly_cents", null);
  return isInt(cents) && cents > 0 ? cents : null;
}

/** ark_has_phone_addon */
export async function hasPhoneAddon(
  ctx: Ctx,
  customerId: string,
): Promise<boolean> {
  const known = await ctx.db.value(
    `SELECT 1 FROM phone_accounts WHERE customer_id = ?
     UNION SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND (',' || addons || ',') LIKE '%,phone,%'`,
    customerId,
    customerId,
  );
  return Boolean(known) || (await phoneAddonActive(ctx, customerId));
}

/** ark_phone_addon_active */
export async function phoneAddonActive(
  ctx: Ctx,
  customerId: string,
): Promise<boolean> {
  const found = await ctx.db.value(
    `SELECT 1 FROM phone_addons WHERE customer_id = ?
     AND (status = 'active' OR (status = 'past_due' AND updated_at >= ?))`,
    customerId,
    ctx.time() - ARK_ADDON_PAST_DUE_DAYS * 86400,
  );
  return Boolean(found);
}

/** ark_phone_addon_price */
export function phoneAddonPrice(ctx: Ctx, interval: string): string | null {
  const price = str(
    field(
      ctx.cfg("stripe_buy", {}),
      interval === "year" ? "phone_annual" : "phone",
    ) ?? "",
  );
  return /^price_[A-Za-z0-9_]{1,80}$/.test(price) ? price : null;
}

/** ark_phone_addon_cents */
export function phoneAddonCents(ctx: Ctx): number | null {
  const cents = ctx.cfg<unknown>("phone_addon_monthly_cents", null);
  return isInt(cents) && cents > 0 ? cents : null;
}

// ---- 24/7 Priority Support -------------------------------------------------------------------------

const ARK_SUPPORT_247_LOOKUP = "arkagent_support_247_monthly_eur";
const ARK_SUPPORT_247_CENTS = 10000;

/** ark_support_247_offer */
export function support247Offer(): Row {
  return {
    monthlyCents: ARK_SUPPORT_247_CENTS,
    currency: "eur",
    vat: "excluded",
    scope: {
      el: "Υποστήριξη 24/7: απάντηση μέσα σε 1 ώρα, όλο το 24ωρο, 7 ημέρες την εβδομάδα, και επίλυση μέσα σε 1 εργάσιμη ημέρα, για το Ark Team, τους ψηφιακούς υπαλλήλους και το γλωσσικό μοντέλο. €100,00 / μήνα, σταθερή τιμή, χωρίς έκπτωση. Πληρωμή μηνιαία, προκαταβολικά. Προστίθεται ΦΠΑ 24%.",
      en: "24/7 support: response within 1 hour, around the clock, 7 days a week, and resolution within 1 business day, for Ark Team, the digital employees and the language model. €100.00 / month, flat price, no discount. Payment monthly, in advance. VAT at 24% is added.",
    },
  };
}

/** ark_support_247_price */
export async function support247Price(ctx: Ctx): Promise<string | null> {
  const answer = await stripeGet(ctx, "/v1/prices", {
    lookup_keys: [ARK_SUPPORT_247_LOOKUP],
    active: "true",
    limit: 1,
  });
  const price = field(answer, "data", 0);
  if (
    !isArray(price) ||
    price.lookup_key !== ARK_SUPPORT_247_LOOKUP ||
    price.active !== true ||
    intOf(price.unit_amount, -1) !== ARK_SUPPORT_247_CENTS ||
    str(price.currency).toLowerCase() !== "eur" ||
    price.type !== "recurring" ||
    field(price, "recurring", "interval") !== "month" ||
    price.tax_behavior !== "exclusive" ||
    !PRICE_ID.test(str(price.id))
  ) {
    ctx.log(
      "ark-support-247: the Stripe price is missing or differs from the offer.",
    );
    return null;
  }
  return str(price.id);
}

/** ark_support_plan_view */
export async function supportPlanView(
  ctx: Ctx,
  customerId: string,
): Promise<Row | null> {
  const row = await ctx.db.first<{
    status: string;
    started_at: number;
    paid_until: number | null;
  }>(
    "SELECT * FROM support_plans WHERE customer_id = ? ORDER BY started_at DESC LIMIT 1",
    customerId,
  );
  if (!row) return null;
  return {
    status: str(row.status),
    startedAt: isoZ(Number(row.started_at)),
    paidUntil: row.paid_until ? isoZ(Number(row.paid_until)) : null,
  };
}

// ---- The Control Board's intake (signed, with an outbox) ---------------------------------------

/** A signed POST to the board (X-Ark-Time, X-Ark-Nonce, X-Ark-Signature); the status (0: not reached) and body. */
export async function boardPost(
  ctx: Ctx,
  url: string,
  body: string,
  timeoutMs = 10_000,
): Promise<{ status: number; text: string }> {
  const secret = ctx.text("intake_secret");
  const time = String(ctx.time());
  const nonce = base64url(randomBytes(18));
  try {
    const response = await ctx.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ark-Time": time,
        "X-Ark-Nonce": nonce,
        "X-Ark-Signature": await hmacHex(secret, `${time}.${nonce}.${body}`),
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status, text: await response.text() };
  } catch {
    return { status: 0, text: "" };
  }
}

/** ark_board_send: one message to the board; it waits in board_outbox until the board has it. */
export async function boardSend(
  ctx: Ctx,
  path: string,
  payload: Row,
): Promise<boolean> {
  await ctx.db.run(
    "INSERT INTO board_outbox (path, body, at) VALUES (?, ?, ?)",
    path,
    phpJson(payload, { slashes: true, unicode: true }),
    ctx.time(),
  );
  return (await boardFlush(ctx)) === 0;
}

/** ark_board_flush: delivers what waits, oldest first; how many still wait. */
export async function boardFlush(ctx: Ctx, limit = 10): Promise<number> {
  const intake = ctx.text("intake_url");
  const secret = ctx.text("intake_secret");
  const waiting = async () =>
    Number(await ctx.db.value("SELECT COUNT(*) FROM board_outbox"));
  if (intake === "" || secret.length < 32) return waiting();
  const rows = await ctx.db.all<{ id: number; path: string; body: string }>(
    `SELECT id, path, body FROM board_outbox ORDER BY id LIMIT ${limit}`,
  );
  for (const row of rows) {
    const url = intake.replace(/\/intake\/app$/, str(row.path));
    const { status } = await boardPost(ctx, url, str(row.body));
    if ((status >= 200 && status < 300) || status === 400) {
      await ctx.db.run("DELETE FROM board_outbox WHERE id = ?", row.id);
      if (status === 400)
        ctx.log(
          `ark-board: the board refused a ${row.path} message as malformed.`,
        );
    } else {
      await ctx.db.run(
        "UPDATE board_outbox SET attempts = attempts + 1 WHERE id = ?",
        row.id,
      );
      ctx.log(
        `ark-board: the board did not take a ${row.path} message (HTTP ${status}); it will be sent again.`,
      );
      break;
    }
  }
  return waiting();
}

// ---- Staff sub-profiles ------------------------------------------------------------------------

export const ARK_SUBPROFILE_MAX = 50;
export const ARK_SUBPROFILE_STEP = 5;
const SUBPROFILE_WANT: Record<string, [string, number]> = {
  month: ["arkagent_subprofile_monthly_eur", 1500],
  year: ["arkagent_subprofile_annual_eur", 14400],
};

/** ark_subprofile_prices */
export async function subprofilePrices(
  ctx: Ctx,
): Promise<Record<"month" | "year", string | null>> {
  const answer = await stripeGet(ctx, "/v1/prices", {
    lookup_keys: [
      "arkagent_subprofile_monthly_eur",
      "arkagent_subprofile_annual_eur",
    ],
    active: "true",
    limit: 2,
  });
  const found: Record<"month" | "year", string | null> = {
    month: null,
    year: null,
  };
  for (const price of listOf(field(answer, "data"))) {
    for (const [interval, [lookup, cents]] of Object.entries(SUBPROFILE_WANT)) {
      if (
        isArray(price) &&
        price.lookup_key === lookup &&
        price.active === true &&
        intOf(price.unit_amount, -1) === cents &&
        str(price.currency).toLowerCase() === "eur" &&
        price.type === "recurring" &&
        field(price, "recurring", "interval") === interval &&
        price.tax_behavior === "exclusive" &&
        PRICE_ID.test(str(price.id))
      ) {
        found[interval as "month" | "year"] = str(price.id);
      }
    }
  }
  return found;
}

/** ark_subprofile_price */
export async function subprofilePrice(
  ctx: Ctx,
  interval = "month",
): Promise<string | null> {
  const price =
    (await subprofilePrices(ctx))[interval as "month" | "year"] ?? null;
  if (price === null)
    ctx.log(
      `ark-subprofile: the Stripe price is missing or differs from ${interval === "year" ? "EUR 144 a year." : "EUR 15 a month."}`,
    );
  return price;
}

/** ark_subscription_interval */
export async function subscriptionInterval(
  ctx: Ctx,
  subscription: string,
): Promise<string | null> {
  const sub = await stripeGet(
    ctx,
    `/v1/subscriptions/${rawurlencode(subscription)}`,
    {},
  );
  for (const one of listOf(field(sub, "items", "data"))) {
    const interval = str(field(one, "price", "recurring", "interval") ?? "");
    if (interval === "month" || interval === "year") return interval;
  }
  return null;
}

/** ark_subprofile_free: the board's row wins over config.php's `subprofiles_free`. */
export async function subprofileFree(
  ctx: Ctx,
  customer: string,
): Promise<number> {
  const at = ctx.time();
  const row = await ctx.db.first<{ count: number; until: number }>(
    "SELECT count, until FROM subprofile_free WHERE customer_id = ?",
    customer,
  );
  if (row)
    return at >= Number(row.until)
      ? 0
      : Math.max(0, Math.min(ARK_SUBPROFILE_STEP, Number(row.count)));
  const one = field(ctx.cfg("subprofiles_free", {}), customer);
  if (!isArray(one) || !isInt(one.count) || typeof one.until !== "string")
    return 0;
  const until = strtotime(one.until);
  if (until === null || at >= until) return 0;
  return Math.max(0, Math.min(ARK_SUBPROFILE_STEP, one.count));
}

/** ark_subprofile_paid: asked of Stripe, never a copy kept here. */
export async function subprofilePaid(
  ctx: Ctx,
  customer: string,
): Promise<{ paid: number; status: string; subscription: string | null }> {
  const db = ctx.db;
  const row = await db.first<Row>(
    "SELECT * FROM subprofile_plans WHERE customer_id = ?",
    customer,
  );
  if (!row) return { paid: 0, status: "none", subscription: null };
  let subscription = str(row.subscription_id ?? "");
  let item = str(row.item_id ?? "");
  if (subscription === "" && str(row.session_id ?? "") !== "") {
    const session = await stripeGet(
      ctx,
      `/v1/checkout/sessions/${rawurlencode(str(row.session_id))}`,
      {
        expand: ["line_items"],
      },
    );
    if (
      field(session, "status") === "complete" &&
      /^sub_[A-Za-z0-9_]+$/.test(str(field(session, "subscription") ?? ""))
    ) {
      subscription = str(field(session, "subscription"));
      await db.run(
        "UPDATE subprofile_plans SET subscription_id = ?, updated_at = ? WHERE customer_id = ?",
        subscription,
        ctx.time(),
        customer,
      );
    }
  }
  if (subscription === "")
    return { paid: 0, status: "checkout", subscription: null };
  const sub = await stripeGet(
    ctx,
    `/v1/subscriptions/${rawurlencode(subscription)}`,
    {},
  );
  const status = str(field(sub, "status") ?? "");
  let quantity = 0;
  const ours = Object.values(await subprofilePrices(ctx)).filter(
    (p): p is string => Boolean(p),
  );
  for (const one of listOf(field(sub, "items", "data"))) {
    if (ours.includes(str(field(one, "price", "id") ?? ""))) {
      quantity = intOf(field(one, "quantity"), 0);
      if (item === "") {
        item = str(field(one, "id") ?? "");
        await db.run(
          "UPDATE subprofile_plans SET item_id = ?, updated_at = ? WHERE customer_id = ?",
          item,
          ctx.time(),
          customer,
        );
      }
    }
  }
  const active = status === "active" || status === "trialing";
  return {
    paid: active ? quantity : 0,
    status: active ? "active" : status || "unknown",
    subscription,
  };
}

/** ark_action_log: blackark.uk's own log of every change made from outside the webhook. */
export async function actionLog(
  ctx: Ctx,
  actor: string,
  action: string,
  target: string,
  detail: Row,
): Promise<void> {
  await ctx.db.run(
    "INSERT INTO board_actions (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)",
    ctx.time(),
    actor,
    action,
    target,
    phpJson(Array.isArray(detail) || Object.keys(detail).length ? detail : [], {
      slashes: true,
      unicode: true,
    }),
  );
}

/** A unix time as gmdate('c'), or null for an empty one (the board's and the app's `$at`). */
export function atC(value: unknown): string | null {
  return value ? isoC(intOf(value)) : null;
}
