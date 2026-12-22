/**
 * TEST ONLY: the real signer (index.ts, signer.ts) on a local port, for blackark.uk's own tests
 * (infra/blackark-checkin/test.sh), so the check-in is tested against the Worker's code, not a copy.
 * Stripe is a stand-in that reads `<dir>/subscriptions.json` on every request ({"sub_…": {status,
 * customer, metadata, items: [{price, quantity, current_period_end}]}}), and answers 502 while
 * `<dir>/stripe_down` exists. Every request to sign is appended to `<dir>/signer.log` as
 * "<kind> <customer>". Never deployed; wrangler.toml names main.ts.
 *
 *   bun infra/licence-signer/local.ts <port> <dir>   (settings from the environment, as the Worker's)
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeNamespace } from "./harness";
import { createWorker } from "./index";
import { LedgerObject } from "./ledger-object";
import type { Env, Platform } from "./types";

const [port = "0", dir = "."] = process.argv.slice(2);

const stripe = (async (input: RequestInfo | URL) => {
  if (existsSync(join(dir, "stripe_down")))
    return new Response("down", { status: 502 });
  const path = new URL(String(input)).pathname;
  const id = /^\/v1\/subscriptions\/([^/]+)$/.exec(path)?.[1];
  const all = existsSync(join(dir, "subscriptions.json"))
    ? (JSON.parse(
        readFileSync(join(dir, "subscriptions.json"), "utf8"),
      ) as Record<
        string,
        {
          status: string;
          customer?: string;
          metadata?: Record<string, string>;
          items: {
            price: string;
            quantity?: number;
            current_period_end?: number;
          }[];
        }
      >)
    : {};
  const sub = id ? all[id] : undefined;
  if (!id || !sub)
    return Response.json(
      { error: { message: "No such object" } },
      { status: 404 },
    );
  return Response.json({
    id,
    status: sub.status,
    customer: sub.customer ?? "cus_local",
    metadata: sub.metadata ?? {},
    items: {
      data: sub.items.map((item) => ({
        price: { id: item.price },
        quantity: item.quantity ?? 1,
        current_period_end: item.current_period_end,
      })),
    },
  });
}) as typeof fetch;

const platform: Platform = { fetch: stripe, now: () => Date.now() };
const env: Env = {
  LEDGER: fakeNamespace((state) => new LedgerObject(state, env, platform)),
  LICENCE_SIGNING_KEY: process.env.LICENCE_SIGNING_KEY,
  STRIPE_KEY: "rk_test_local",
  CALLER_SECRET: process.env.CALLER_SECRET,
  ADMIN_TOKEN: process.env.ADMIN_TOKEN,
  BOARD_TOKEN: process.env.BOARD_TOKEN,
  STRIPE_PRICES: process.env.STRIPE_PRICES,
  STRIPE_API: "https://stripe.local",
  RENEW_URL: process.env.RENEW_URL,
  GRACE_DAYS: "7",
  LEGACY_PUBLIC_KEYS: process.env.LEGACY_PUBLIC_KEYS,
  LIMIT_ADMIN_PER_DAY: "5",
  LIMIT_RESIGN_PER_DAY: "10",
  ADMIN_MAX_DAYS: "400",
};
const worker = createWorker();

const server = Bun.serve({
  port: Number(port),
  hostname: "127.0.0.1",
  async fetch(request) {
    if (new URL(request.url).pathname === "/sign") {
      const body = await request.clone().text();
      try {
        const parsed = JSON.parse(body) as { kind?: string; customer?: string };
        appendFileSync(
          join(dir, "signer.log"),
          `${parsed.kind} ${parsed.customer}\n`,
        );
      } catch {
        appendFileSync(join(dir, "signer.log"), "unreadable\n");
      }
    }
    return worker.fetch(request, env);
  },
});
console.log(`listening ${server.port}`);
