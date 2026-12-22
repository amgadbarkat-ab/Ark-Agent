/**
 * POST /checkin/support/replies/ (support/replies/index.php): BlackArk's replies for the app's Help &
 * support. The same proof as a request; then the board's answer for that install, trimmed to what
 * the app shows. 60 an hour per install; nothing kept but the install id and the time, for an hour.
 */
import { bodyText, type Ctx, JSON_HEADERS, json, NO_INDEX } from "../ctx";
import { addressAllowed, boardPost, installProofOk, listOf } from "../lib";
import {
  CUSTOMER_ID,
  field,
  INSTALL_ID,
  isArray,
  isInt,
  jsonDecode,
  phpJson,
  type Row,
  str,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const PER_INSTALL_PER_HOUR = 60;
const reply = (status: number, body: Row) => json(status, body, HEADERS);

export async function replies(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "POST only." });
  const intakeUrl = ctx.text("intake_url");
  const repliesUrl = ctx.text(
    "intake_replies_url",
    intakeUrl.replace(/\/intake\/app$/, "/intake/replies"),
  );
  const secret = ctx.text("intake_secret");
  if (repliesUrl === "" || repliesUrl === intakeUrl || secret.length < 32) {
    return reply(503, { error: "Support is not set up yet." });
  }
  const raw = await bodyText(request, 1048576);
  if (raw === null) return reply(413, { error: "Too large." });
  const input = jsonDecode(raw);
  if (!isArray(input)) return reply(400, { error: "Not JSON." });
  const customer = str(input.customerId ?? "");
  const install = str(input.installId ?? "");
  const unverified =
    customer === "unverified" && (input.proof ?? null) === null;
  if (
    !CUSTOMER_ID.test(customer) ||
    (customer === "unverified" && !unverified) ||
    !INSTALL_ID.test(install)
  ) {
    return reply(400, { error: "Not a replies request." });
  }
  if (
    !(await addressAllowed(
      ctx,
      "replies",
      ctx.num("replies_per_address_per_hour", 240),
    ))
  ) {
    return reply(429, { error: "Too many requests." });
  }
  if (
    !unverified &&
    !(await installProofOk(ctx, input.proof ?? null, customer))
  ) {
    return reply(403, { error: "Not signed for this customer." });
  }
  const db = ctx.db;
  await db.run(
    "DELETE FROM support_reply_reads WHERE at < ?",
    ctx.time() - 3600,
  );
  const seen = Number(
    await db.value(
      "SELECT COUNT(*) FROM support_reply_reads WHERE install_id = ?",
      install,
    ),
  );
  if (seen >= PER_INSTALL_PER_HOUR)
    return reply(429, { error: "Asked too often. Try again later." });
  await db.run(
    "INSERT INTO support_reply_reads (install_id, at) VALUES (?, ?)",
    install,
    ctx.time(),
  );
  const forward = phpJson(
    { customerId: customer, installId: install },
    { slashes: true },
  );
  const { status, text } = await boardPost(ctx, repliesUrl, forward, 15_000);
  const body = jsonDecode(text);
  const cases = field(body, "cases");
  if (status !== 200 || !isArray(body) || !isArray(cases)) {
    ctx.log(`ark-support-replies: the board did not answer (HTTP ${status})`);
    return reply(502, {
      error: "Support could not be reached. Try again later.",
    });
  }
  const limited = (value: unknown, max: number): string | null =>
    typeof value === "string" && new TextEncoder().encode(value).length <= max
      ? value
      : null;
  const out: Row[] = [];
  for (const one of listOf(cases).slice(0, 20)) {
    if (!isArray(one) || !isInt(one.case) || !isArray(one.replies)) continue;
    const answers: Row[] = [];
    for (const answer of listOf(one.replies).slice(0, 50)) {
      if (
        !isArray(answer) ||
        limited(answer.text ?? null, 40000) === null ||
        limited(answer.at ?? null, 40) === null
      )
        continue;
      answers.push({
        at: answer.at,
        language: answer.language === "el" ? "el" : "en",
        text: answer.text,
        english: limited(answer.english ?? null, 40000),
      });
    }
    out.push({
      case: one.case,
      subject: limited(one.subject ?? null, 1000) ?? "",
      status: ["new", "open", "waiting", "solved", "closed"].includes(
        one.status as string,
      )
        ? one.status
        : "open",
      openedAt: limited(one.openedAt ?? null, 40) ?? "",
      replies: answers,
    });
  }
  return reply(200, { cases: out });
}
