/**
 * The Worker in front of the signer's Durable Object. It answers GET /health itself, and passes on
 * POST /sign and GET /board/signings only once the caller has proved who it is (caller.ts), at most
 * 16 KB each. Everything else is 404.
 */
import { boardAllowed, callerRefusal } from "./caller";
import { type SigningKey, signingKeyFrom } from "./crypto";
import { parsePrices } from "./stripe";
import type { Env } from "./types";

const ROUTES = new Set(["POST /sign", "GET /board/signings", "GET /health"]);
const MAX_BODY = 16 * 1024;

const notFound = () => new Response("Not found.", { status: 404 });
const refuse = (status: number, error: string) =>
  Response.json(
    { error },
    { status, headers: { "cache-control": "no-store" } },
  );

/** The body as text, or null when it is larger than allowed; reading stops there. */
async function bodyText(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
    return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function createWorker(now: () => number = () => Date.now()) {
  // The key is read once per isolate and per value of the secret.
  let known: { seed: string; key: Promise<SigningKey | null> } | null = null;
  const publicKey = async (env: Env) => {
    const seed = env.LICENCE_SIGNING_KEY ?? "";
    if (known?.seed !== seed) known = { seed, key: signingKeyFrom(seed) };
    return (await known.key)?.publicKey ?? null;
  };
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const { pathname } = new URL(request.url);
      const route = `${request.method} ${pathname}`;
      if (!ROUTES.has(route)) return notFound();
      if (route === "GET /health") {
        const key = await publicKey(env);
        return Response.json(
          { ok: key !== null, publicKey: key },
          { headers: { "cache-control": "no-store" } },
        );
      }
      let body: string | undefined;
      if (route === "POST /sign") {
        if (
          (env.CALLER_SECRET?.trim() ?? "").length < 32 ||
          !env.STRIPE_KEY?.trim() ||
          !parsePrices(env.STRIPE_PRICES) ||
          !(await publicKey(env))
        )
          return refuse(503, "The signer is not set up. Nothing was signed.");
        const text = await bodyText(request);
        if (text === null) return refuse(413, "Too large.");
        const why = await callerRefusal(request.headers, text, env, now());
        if (why) return refuse(403, why);
        body = text;
      } else if (!(await boardAllowed(request.headers, env))) return notFound();
      const stub = env.LEDGER.get(env.LEDGER.idFromName("ledger"));
      return stub.fetch(
        new Request(`https://ledger${pathname}`, {
          method: request.method,
          headers: request.headers,
          body,
        }),
      );
    },
  };
}
