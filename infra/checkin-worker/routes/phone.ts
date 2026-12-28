/**
 * POST /checkin/phone/ (phone/index.php): the phone relay's balance and charges. Signed with
 * `relay_secret` (X-Ark-Time, X-Ark-Signature: hex HMAC-SHA256 of "<time>.<body>"), within 5 minutes.
 * {"action":"balance"} or {"action":"charge", callId, parts}; both answer the balance and the
 * month's calls, and a charge what the whole call has cost so far.
 */

import { concat, hashEquals, hmacHex, utf8 } from "../crypto";
import { answer, bodyRaw, type Ctx, JSON_HEADERS } from "../ctx";
import {
  ARK_PHONE_KINDS,
  intOf,
  meterFlush,
  meterQueue,
  type PhoneKind,
  phoneAutoTopup,
  phoneCall,
  phoneCost,
  phoneLowEmail,
  phonePost,
  phoneView,
} from "../lib";
import {
  CUSTOMER_ID,
  field,
  isArray,
  isInt,
  jsonDecode,
  phpJson,
  str,
} from "../php";

const reply = (status: number, body: unknown) =>
  answer(status, phpJson(body, { slashes: true }), JSON_HEADERS);

export async function phone(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "POST only." });
  const secret = ctx.text("relay_secret");
  if (secret.length < 32) return reply(503, { error: "Not configured." });
  const raw = await bodyRaw(request, 8192);
  if (raw === null) return reply(413, { error: "Too large." });
  const time = intOf(request.headers.get("x-ark-time") ?? 0);
  const signature = request.headers.get("x-ark-signature") ?? "";
  const want = await hmacHex(secret, concat(utf8(`${time}.`), raw.bytes));
  if (Math.abs(ctx.time() - time) > 300 || !hashEquals(want, signature))
    return reply(403, { error: "Bad signature." });
  const body = jsonDecode(raw.text);
  const customer = isArray(body) ? str(body.customerId ?? "") : "";
  if (!CUSTOMER_ID.test(customer)) return reply(400, { error: "No customer." });
  const action = field(body, "action");
  if (action === "balance") return reply(200, await phoneView(ctx, customer));
  if (action !== "charge") return reply(400, { error: "Unknown action." });
  const callId = str(field(body, "callId") ?? "");
  const parts = field(body, "parts");
  const list = Array.isArray(parts)
    ? parts
    : isArray(parts)
      ? Object.values(parts)
      : null;
  if (
    !/^CA[0-9a-f]{32}$/.test(callId) ||
    list === null ||
    list.length < 1 ||
    list.length > 3
  ) {
    return reply(400, { error: "Not a charge." });
  }
  for (const part of list) {
    const kind = field(part, "kind");
    const seconds = field(part, "seconds");
    if (
      !ARK_PHONE_KINDS.includes(kind as PhoneKind) ||
      !isInt(seconds) ||
      seconds < 0 ||
      seconds > 86400
    ) {
      return reply(400, { error: "Not a charge." });
    }
  }
  for (const part of list) {
    const kind = field(part, "kind") as PhoneKind;
    const cost = phoneCost(ctx, kind, field(part, "seconds") as number);
    if (cost.mils > 0) {
      await phonePost(
        ctx,
        customer,
        `call:${callId}:${kind}`,
        kind,
        cost.minutes,
        -cost.mils,
      );
      try {
        await meterQueue(ctx, customer, callId, kind, cost.minutes);
      } catch (error) {
        ctx.log(
          `ark-meter: not queued: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
  // The relay waits 3 seconds at most: it hears the balance first, and the rest follows.
  const view = await phoneView(ctx, customer);
  await ctx.afterwards(async () => {
    // Cloudflare stops this about 30 seconds after the answer: what matters most goes first.
    if (view.state !== "ok") {
      await phoneLowEmail(ctx, customer, view);
      await phoneAutoTopup(ctx, customer);
    }
    await meterFlush(ctx, 50);
  });
  return reply(200, { ...view, call: await phoneCall(ctx, customer, callId) });
}
