/**
 * POST /checkin/renew/ (renew/index.php): where an install asks for its licence key. Only to the
 * install itself: its proof (a signed trial profile, activation code or licence key, signed with any
 * of BlackArk's licence keys, old ones included), or, from v0.1.44 to v0.1.48, a key's number. While
 * the subscription stands, also BlackArk's signed confirmation for this install; while the phone
 * add-on bought in the app is on, its signed grant.
 */
import { answer, bodyText, type Ctx, JSON_HEADERS, NO_INDEX } from "../ctx";
import {
  addressAllowed,
  installProofOk,
  issuedNonceOk,
  keyPayload,
  noteLicenceKey,
  phoneAddonActive,
  signAddons,
  signConfirmation,
  signerResign,
} from "../lib";
import {
  CUSTOMER_ID,
  isArray,
  jsonDecode,
  phpJson,
  type Row,
  str,
  strtotime,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };

function renewAnswer(status: number, body: Row = {}): Response {
  return answer(
    status,
    Object.keys(body).length ? phpJson(body, { slashes: true }) : "{}",
    HEADERS,
  );
}

export async function renew(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return renewAnswer(405);
  const raw = await bodyText(request, 1048576);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return renewAnswer(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  const validUntil = body.validUntil ?? null;
  const has =
    validUntil === null
      ? 0
      : typeof validUntil === "string"
        ? strtotime(validUntil)
        : null;
  if (!CUSTOMER_ID.test(customer) || has === null) return renewAnswer(400);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      install,
    )
  )
    return renewAnswer(403);

  const db = ctx.db;
  await db.run("DELETE FROM renew_requests WHERE at < ?", ctx.time() - 3600);
  const count = Number(
    await db.value(
      "SELECT COUNT(*) FROM renew_requests WHERE install_id = ?",
      install,
    ),
  );
  if (count >= ctx.num("renew_per_install_per_hour", 150))
    return renewAnswer(429);
  await db.run(
    "INSERT INTO renew_requests (install_id, at) VALUES (?, ?)",
    install,
    ctx.time(),
  );
  if (
    !(await addressAllowed(
      ctx,
      "renew",
      ctx.num("renew_per_address_per_hour", 600),
    ))
  )
    return renewAnswer(429);

  const proof = body.proof ?? null;
  const ok =
    proof === null && typeof body.nonce === "string"
      ? await issuedNonceOk(ctx, customer, body.nonce)
      : await installProofOk(ctx, proof, customer);
  if (!ok) return renewAnswer(403);

  // Which key signed the licence this install holds, for the board's count of those on the old one.
  await noteLicenceKey(ctx, install, proof);

  let row = await db.first<Row>(
    "SELECT * FROM licenses WHERE customer_id = ? AND status = 'active' AND license_key IS NOT NULL ORDER BY valid_until DESC LIMIT 1",
    customer,
  );
  // A key signed before the licence signer is signed again under its key, for the same licence.
  if (row) row = await signerResign(ctx, row);
  // While Stripe retries a failed payment (past_due) the confirmation still comes; once cancelled, not.
  const current = await db.first<Row>(
    "SELECT * FROM licenses WHERE customer_id = ? AND status IN ('active', 'past_due') AND license_key IS NOT NULL ORDER BY status = 'active' DESC, valid_until DESC LIMIT 1",
    customer,
  );
  const extra: Row = {};
  const confirmed = current
    ? await signConfirmation(ctx, customer, install, current)
    : null;
  if (confirmed !== null) extra.confirmed = confirmed;
  if (await phoneAddonActive(ctx, customer)) {
    const paying = await db.value(
      "SELECT subscription_id FROM phone_addons WHERE customer_id = ?",
      customer,
    );
    const grant = await signAddons(
      ctx,
      customer,
      install,
      ["phone"],
      typeof paying === "string" ? paying : null,
    );
    if (grant !== null) extra.addons = grant;
  }
  const rowUntil = row ? (strtotime(str(row.valid_until)) ?? 0) : 0;
  if (row && rowUntil > has)
    return renewAnswer(200, { key: row.license_key, ...extra });
  const nonce = str(body.nonce ?? "");
  if (row && nonce !== "" && rowUntil === has) {
    const payload = keyPayload(row.license_key);
    if (payload && (payload.nonce ?? "") !== nonce)
      return renewAnswer(200, { key: row.license_key, ...extra });
  }
  return renewAnswer(200, extra);
}
