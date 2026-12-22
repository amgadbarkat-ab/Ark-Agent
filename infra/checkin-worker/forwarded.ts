/**
 * Requests that blackark.uk on one.com passes on (forward.php). DNS stays at one.com, so installed
 * apps, Stripe and links keep blackark.uk's addresses, and one.com hands each request to this Worker.
 * All of them come from one.com's own address, so the forwarder says who really asked, and signs that
 * with `forward_secret`, which opens nothing else:
 *
 *   X-Ark-Forward-Time, X-Ark-Forward-Address, X-Ark-Forward-Scheme and X-Ark-Forward-Signature, the
 *   hex HMAC-SHA256 of "<time>\n<address>\n<scheme>\n<method>\n<path and query>\n<SHA-256 of the body>".
 *
 * A request without them is one that came here directly, with Cloudflare's word for its address. One
 * with a wrong or old signature is refused.
 */
import { hashEquals, hmacHex, sha256Hex } from "./crypto";

const FRESH_SECONDS = 300;

export type Caller = { ip: string; secure: boolean };

export async function forwardedCaller(
  request: Request,
  body: Uint8Array,
  secret: string,
  now: number,
): Promise<Caller | "direct" | "refused"> {
  const signature = request.headers.get("x-ark-forward-signature");
  if (signature === null) return "direct";
  const time = request.headers.get("x-ark-forward-time") ?? "";
  const ip = request.headers.get("x-ark-forward-address") ?? "";
  const scheme = request.headers.get("x-ark-forward-scheme") ?? "";
  const url = new URL(request.url);
  if (
    secret.length < 32 ||
    !/^\d{1,12}$/.test(time) ||
    Math.abs(now - Number(time)) > FRESH_SECONDS ||
    !/^[0-9A-Fa-f:.]{2,45}$/.test(ip) ||
    !["http", "https"].includes(scheme)
  )
    return "refused";
  const want = await hmacHex(
    secret,
    [
      time,
      ip,
      scheme,
      request.method,
      url.pathname + url.search,
      await sha256Hex(body),
    ].join("\n"),
  );
  return hashEquals(want, signature)
    ? { ip, secure: scheme === "https" }
    : "refused";
}
