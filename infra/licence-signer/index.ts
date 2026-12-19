/**
 * The Worker in front of the signer's Durable Object: it passes on POST /sign, GET /board/signings
 * and GET /health, at most 16 KB each, and answers everything else 404.
 */
import type { Env } from "./types";

const ROUTES = new Set(["POST /sign", "GET /board/signings", "GET /health"]);
const MAX_BODY = 16 * 1024;

export function createWorker() {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      if (!ROUTES.has(`${request.method} ${url.pathname}`))
        return new Response("Not found.", { status: 404 });
      let body: string | undefined;
      if (request.method === "POST") {
        body = await request.text();
        if (body.length > MAX_BODY)
          return Response.json({ error: "Too large." }, { status: 413 });
      }
      const stub = env.LEDGER.get(env.LEDGER.idFromName("ledger"));
      return stub.fetch(
        new Request(`https://ledger${url.pathname}`, {
          method: request.method,
          headers: request.headers,
          body,
        }),
      );
    },
  };
}
