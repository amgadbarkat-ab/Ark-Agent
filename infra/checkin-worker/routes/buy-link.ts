/**
 * POST /checkin/buy/link/ (buy/link/index.php): the app's "Buy a licence" link, signed for the
 * customer once the install proves it is that customer. {"buyUrl": "…/buy/?customer=…&e=…&t=…"}.
 */
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import { buyLinkSecret, buyUrl, installProofOk, requestAllowed } from "../lib";
import { CUSTOMER_ID, INSTALL_ID, isArray, jsonDecode, str } from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const linkAnswer = (
  status: number,
  body: Record<string, unknown> = {},
  extra: Record<string, string> = {},
) => jsonOrEmpty(status, body, { ...HEADERS, ...extra });

export async function buyLink(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return linkAnswer(405, {}, { Allow: "POST" });
  const raw = await bodyText(request, 65536);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return linkAnswer(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer) || customer === "unverified")
    return linkAnswer(400);
  if (!INSTALL_ID.test(install)) return linkAnswer(403);
  if (buyLinkSecret(ctx) === null) return linkAnswer(503);
  if (
    !(await requestAllowed(
      ctx,
      "buy_link",
      install,
      ctx.num("buy_link_per_install_per_hour", 30),
      ctx.num("buy_link_per_address_per_hour", 120),
    ))
  ) {
    return linkAnswer(429);
  }
  if (!(await installProofOk(ctx, body.proof ?? null, customer)))
    return linkAnswer(403);
  const extra =
    body.addPhone === true
      ? "&addphone=1"
      : body.phone === true
        ? "&phone=1"
        : "";
  return linkAnswer(200, { buyUrl: await buyUrl(ctx, customer, extra) });
}
