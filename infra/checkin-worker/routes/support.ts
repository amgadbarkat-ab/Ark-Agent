/**
 * POST /checkin/support/ (support/index.php): the app's Help & support. Checked against the install's
 * proof (or, before activation, customer "unverified" with no proof, 3 a day per install and per
 * address), limited to 10 a day per install, forwarded to the Control Board signed with
 * `intake_secret`, and answered with the board's case number. Only the install id, the request id,
 * the time and, before activation, a keyed hash of the address are kept, for a day.
 */

import { hmacHex } from "../crypto";
import {
  addressNet,
  bodyText,
  type Ctx,
  JSON_HEADERS,
  json,
  NO_INDEX,
} from "../ctx";
import { boardFlush, boardPost, installProofOk, now } from "../lib";
import {
  CUSTOMER_ID,
  cutChars,
  field,
  INSTALL_ID,
  isArray,
  isEmail,
  isInt,
  jsonDecode,
  phpJson,
  phpTrim,
  type Row,
  str,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const MAX_BODY = 1048576;
const PER_INSTALL_PER_DAY = 10;
const UNVERIFIED_PER_DAY = 3;
const reply = (status: number, body: Row) => json(status, body, HEADERS);

export async function support(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "POST only." });
  const intakeUrl = ctx.text("intake_url");
  const secret = ctx.text("intake_secret");
  if (intakeUrl === "" || secret.length < 32)
    return reply(503, { error: "Support is not set up yet." });
  const raw = await bodyText(request, MAX_BODY);
  if (raw === null) return reply(413, { error: "Too large." });
  const input = jsonDecode(raw);
  if (!isArray(input)) return reply(400, { error: "Not JSON." });
  const text = (key: string, max: number): string | null => {
    const value = input[key];
    return typeof value === "string" &&
      phpTrim(value) !== "" &&
      new TextEncoder().encode(value).length <= max
      ? phpTrim(value)
      : null;
  };
  const customer = str(input.customerId ?? "");
  const install = str(input.installId ?? "");
  const requestId = str(input.requestId ?? "");
  const unverified =
    customer === "unverified" && (input.proof ?? null) === null;
  const contact = input.contactEmail ?? null;
  const replyEmail = input.replyEmail ?? null;
  const emailOk = (value: unknown) =>
    typeof value === "string" &&
    new TextEncoder().encode(value).length <= 254 &&
    isEmail(value);
  if (
    !CUSTOMER_ID.test(customer) ||
    (customer === "unverified" && !unverified) ||
    (contact !== null && (!unverified || !emailOk(contact))) ||
    (replyEmail !== null && (unverified || !emailOk(replyEmail))) ||
    !INSTALL_ID.test(install) ||
    !INSTALL_ID.test(requestId) ||
    text("appVersion", 32) === null ||
    text("subject", 600) === null ||
    text("message", 24000) === null ||
    !(input.language === "el" || input.language === "en") ||
    typeof input.urgent !== "boolean"
  ) {
    return reply(400, { error: "Not a support request." });
  }
  const db = ctx.db;
  await boardFlush(ctx, 5);
  let plan: string;
  const at = ctx.time();
  if (unverified) {
    const from = await hmacHex(secret, addressNet(ctx.ip));
    await db.run("DELETE FROM support_unverified WHERE at < ?", at - 86400);
    const seen = await db.first<{ a: number; b: number }>(
      "SELECT (SELECT COUNT(*) FROM support_unverified WHERE install_id = ? AND request_id <> ?) AS a, (SELECT COUNT(*) FROM support_unverified WHERE address_hash = ? AND request_id <> ?) AS b",
      install,
      requestId,
      from,
      requestId,
    );
    if (
      Number(seen?.a) >= UNVERIFIED_PER_DAY ||
      Number(seen?.b) >= UNVERIFIED_PER_DAY
    ) {
      return reply(429, { error: "Too many requests today." });
    }
    await db.run(
      "INSERT OR IGNORE INTO support_unverified (install_id, request_id, address_hash, at) VALUES (?, ?, ?, ?)",
      install,
      requestId,
      from,
      at,
    );
    plan = "none";
  } else {
    if (!(await installProofOk(ctx, input.proof ?? null, customer)))
      return reply(403, { error: "Not signed for this customer." });
    await db.run("DELETE FROM support_requests WHERE at < ?", at - 86400);
    const count = Number(
      await db.value(
        "SELECT COUNT(*) FROM support_requests WHERE install_id = ? AND request_id <> ?",
        install,
        requestId,
      ),
    );
    if (count >= PER_INSTALL_PER_DAY)
      return reply(429, { error: "Too many requests today." });
    await db.run(
      "INSERT OR IGNORE INTO support_requests (install_id, request_id, at) VALUES (?, ?, ?)",
      install,
      requestId,
      at,
    );
    const licence = await db.value(
      "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1",
      customer,
      now(ctx),
    );
    plan = licence ? "paid" : "trial";
  }
  const diagnostics = input.diagnostics ?? null;
  const forward = phpJson(
    {
      requestId,
      customerId: customer,
      installId: install,
      appVersion: text("appVersion", 32),
      language: input.language,
      subject: cutChars(str(text("subject", 600)), 200),
      message: cutChars(str(text("message", 24000)), 8000),
      urgent: input.urgent,
      plan,
      diagnostics: isArray(diagnostics) ? diagnostics : null,
      ...(unverified
        ? { contactEmail: typeof contact === "string" ? contact : null }
        : { replyEmail: typeof replyEmail === "string" ? replyEmail : null }),
    },
    { slashes: true, unicode: true },
  );
  const { status, text: answerText } = await boardPost(
    ctx,
    intakeUrl,
    forward,
    15_000,
  );
  const body = jsonDecode(answerText);
  if (
    (status === 200 || status === 201) &&
    isArray(body) &&
    isInt(field(body, "case"))
  ) {
    return reply(200, { case: field(body, "case") });
  }
  if (status === 400 || status === 429) {
    return reply(status, {
      error:
        status === 429 ? "Too many requests today." : "Not a support request.",
    });
  }
  ctx.log(`ark-support: the board did not take a request (HTTP ${status})`);
  return reply(502, {
    error: "Support could not be reached. The app will send it again.",
  });
}
