/**
 * POST /checkin/support/priority/ (support/priority/index.php): 24/7 Priority Support for the app:
 * the offer, this customer's plan and a signed buy link. It also delivers what waits for the board.
 */
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import {
  addressAllowed,
  boardFlush,
  buyUrl,
  paidOrRecent,
  support247Offer,
  supportPlanView,
} from "../lib";
import { CUSTOMER_ID, INSTALL_ID, isArray, jsonDecode, str } from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const reply = (status: number, body: Record<string, unknown> = {}) =>
  jsonOrEmpty(status, body, HEADERS);

export async function priority(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405);
  const raw = await bodyText(request, 1048576);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return reply(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer) || customer === "unverified")
    return reply(400);
  if (!INSTALL_ID.test(install)) return reply(403);
  const db = ctx.db;
  await db.run("DELETE FROM priority_requests WHERE at < ?", ctx.time() - 3600);
  const count = Number(
    await db.value(
      "SELECT COUNT(*) FROM priority_requests WHERE install_id = ?",
      install,
    ),
  );
  if (count >= ctx.num("servers_per_install_per_hour", 60)) return reply(429);
  await db.run(
    "INSERT INTO priority_requests (install_id, at) VALUES (?, ?)",
    install,
    ctx.time(),
  );
  if (
    !(await addressAllowed(
      ctx,
      "priority",
      ctx.num("servers_per_address_per_hour", 240),
    ))
  )
    return reply(429);
  if (!(await paidOrRecent(ctx, body.proof ?? null, customer)))
    return reply(403);
  await boardFlush(ctx, 5);
  const plan = await supportPlanView(ctx, customer);
  return reply(200, {
    offer: support247Offer(),
    plan,
    // The live chat (support/chat/): not open yet, part of what 24/7 support offers, or this customer's.
    chat:
      ctx.cfg<unknown>("chat_open", false) !== true
        ? "off"
        : plan?.status === "active"
          ? "on"
          : "offered",
    buyUrl: await buyUrl(ctx, customer, "&support=247"),
  });
}
