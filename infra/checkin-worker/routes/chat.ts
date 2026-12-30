/**
 * POST /checkin/support/chat/ (support/chat/index.php): the app's live support chat, with the same
 * proof as a support request. A new chat starts only while `chat_open` is true and only for customers
 * who pay for 24/7 Priority Support; the board hears that as `open`. Reading a chat, and writing to
 * the person who has it, always go on, so nobody loses an answer when a payment fails or the chat is
 * switched off. The board's answer is trimmed to what the app shows, and nothing of the chat is kept
 * here: only the limits, for an hour.
 */
import { bodyText, type Ctx, JSON_HEADERS, json, NO_INDEX } from "../ctx";
import {
  addressAllowed,
  boardPost,
  installProofOk,
  listOf,
  now,
  requestAllowed,
  supportPlanView,
} from "../lib";
import {
  CUSTOMER_ID,
  field,
  INSTALL_ID,
  isArray,
  isInt,
  jsonDecode,
  phpJson,
  phpTrim,
  type Row,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const reply = (status: number, body: Row) => json(status, body, HEADERS);
const bytes = (text: string) => new TextEncoder().encode(text).length;
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value);

export async function chat(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "POST only." });
  const intakeUrl = ctx.text("intake_url");
  const chatUrl = intakeUrl.replace(/\/intake\/app$/, "/intake/chat");
  if (
    chatUrl === "" ||
    chatUrl === intakeUrl ||
    ctx.text("intake_secret").length < 32
  )
    return reply(503, { error: "The chat is not set up yet." });
  const raw = await bodyText(request, 1048576);
  if (raw === null) return reply(413, { error: "Too large." });
  const input = jsonDecode(raw);
  if (!isArray(input)) return reply(400, { error: "Not JSON." });
  const { customerId: customer, installId: install, person, language } = input;
  const message = input.message ?? null;
  const handOver = input.handOver ?? false;
  const text = isArray(message) ? message.text : null;
  if (
    !matches(customer, CUSTOMER_ID) ||
    !matches(install, INSTALL_ID) ||
    !matches(person, /^[0-9a-f]{32,64}$/) ||
    !matches(input.appVersion, /^[0-9A-Za-z.+-]{1,40}$/) ||
    (language !== "el" && language !== "en") ||
    typeof handOver !== "boolean" ||
    (message !== null &&
      (!isArray(message) ||
        !matches(message.id, INSTALL_ID) ||
        typeof text !== "string" ||
        phpTrim(text) === "" ||
        bytes(text) > 16000))
  )
    return reply(400, { error: "Not a chat message." });
  if (
    !(await addressAllowed(
      ctx,
      "chat",
      ctx.num("chat_per_address_per_hour", 6000),
    ))
  )
    return reply(429, { error: "Too many requests." });
  if (!(await installProofOk(ctx, input.proof ?? null, customer)))
    return reply(403, { error: "Not signed for this customer." });
  const paid = (await supportPlanView(ctx, customer))?.status === "active";
  const licence = await ctx.db.value(
    "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1",
    customer,
    now(ctx),
  );
  const plan = licence ? "paid" : "trial";
  if (
    !(await requestAllowed(
      ctx,
      "chat-install",
      install,
      ctx.num("chat_per_install_per_hour", 3000),
      Number.MAX_SAFE_INTEGER,
    ))
  )
    return reply(429, { error: "Too many requests." });

  const open = paid && ctx.cfg<unknown>("chat_open", false) === true;
  const look = {
    customerId: customer,
    installId: install,
    person,
    language,
    plan,
    appVersion: input.appVersion,
    open,
    handOver: false,
    message: null,
  };
  const ask = (more: Row) =>
    boardPost(
      ctx,
      chatUrl,
      phpJson({ ...look, ...more }, { slashes: true, unicode: true }),
      15_000,
    );
  let status = 0;
  let answer = "";
  let mayWrite = open;
  if (!open && message !== null) {
    // No new chat for this customer: the message goes on only when the board says that a person has
    // their chat. Asked first, so a board that does not know this rule never gets the message.
    ({ status, text: answer } = await ask({}));
    const seen = status === 200 ? jsonDecode(answer) : null;
    mayWrite = isArray(seen) && seen.canWrite === true;
    if (isArray(seen) && !mayWrite) status = 409;
  }
  if (mayWrite || message === null)
    ({ status, text: answer } = await ask({
      handOver: handOver && open,
      message: isArray(message)
        ? { id: message.id, text: phpTrim(text as string) }
        : null,
    }));
  // No new chat can start: without 24/7 support, or while the chat is closed or has no assistant.
  if (status === 409)
    return paid
      ? reply(503, { error: "The chat is not open." })
      : reply(402, { error: "The chat comes with 24/7 Priority Support." });
  // The board refused this message itself; the same again would not help.
  if (status === 400) return reply(400, { error: "Not a chat message." });
  if (status === 429) return reply(429, { error: "Too many messages." });
  const body = jsonDecode(answer);
  const list = field(body, "messages");
  if (status !== 200 || !isArray(body) || !isArray(list)) {
    ctx.log(`ark-support-chat: the board did not answer (HTTP ${status})`);
    return reply(502, {
      error: "BlackArk could not be reached. Try again shortly.",
    });
  }
  const messages: Row[] = [];
  // The board's ids: m, what the customer wrote; a, its automatic reply; r, a person's answer.
  for (const one of listOf(list).slice(-200)) {
    if (
      !isArray(one) ||
      !matches(one.id, /^[mar]\d{1,12}$/) ||
      typeof one.at !== "string" ||
      bytes(one.at) > 40 ||
      typeof one.text !== "string" ||
      bytes(one.text) > 40000 ||
      !["customer", "assistant", "blackark"].includes(one.from as string)
    )
      continue;
    messages.push({ id: one.id, at: one.at, from: one.from, text: one.text });
  }
  const state = field(body, "chat");
  return reply(200, {
    chat: isArray(state)
      ? {
          status: state.status === "closed" ? "closed" : "open",
          case: isInt(state.case) ? state.case : null,
        }
      : null,
    canWrite: field(body, "canWrite") === true,
    messages,
  });
}
