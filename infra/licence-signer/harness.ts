/**
 * The licence signer under `bun test`: Durable Object storage on `bun:sqlite`, a stand-in for Stripe's
 * API that keeps every request, a clock the test moves, and throwaway Ed25519 keys made per run.
 * Test code only; nothing here ships, and nothing leaves this machine.
 */
import { Database } from "bun:sqlite";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { hmacHex } from "./crypto";
import { createWorker } from "./index";
import { LedgerObject } from "./ledger-object";
import type {
  DurableObjectNamespace,
  DurableObjectState,
  Env,
  Platform,
} from "./types";

/** A new key pair: the seed as LICENCE_SIGNING_KEY takes it, and the public key as the app has it. */
export function throwawayKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const d = (privateKey.export({ format: "jwk" }) as { d: string }).d;
  const x = (publicKey.export({ format: "jwk" }) as { x: string }).x;
  return {
    seed: Buffer.from(d, "base64url").toString("base64"),
    publicKey: Buffer.from(x, "base64url").toString("base64"),
    privateKey,
    keyObject: publicKey,
  };
}

type Handler = { fetch(request: Request): Promise<Response> };

/** One SQLite database per object name, like the runtime's SQLite-backed Durable Objects. */
export function fakeNamespace(
  make: (state: DurableObjectState) => Handler,
): DurableObjectNamespace & { evict(): void } {
  const objects = new Map<string, Handler>();
  const databases = new Map<string, Database>();
  const object = (name: string): Handler => {
    const found = objects.get(name);
    if (found) return found;
    let db = databases.get(name);
    if (!db) {
      db = new Database(":memory:");
      databases.set(name, db);
    }
    const sqlite = db;
    const made = make({
      storage: {
        sql: {
          exec: <T>(query: string, ...bindings: unknown[]) => {
            const rows = sqlite
              .query(query)
              .all(...(bindings as never[])) as T[];
            return { toArray: () => rows };
          },
        },
      },
    });
    objects.set(name, made);
    return made;
  };
  return {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: (request: Request) => object(id as string).fetch(request),
    }),
    /** Drops the objects from memory; their storage stays, as when the runtime evicts them. */
    evict: () => objects.clear(),
  };
}

export type FakeSubscription = {
  id: string;
  status: string;
  customer?: string;
  metadata?: Record<string, string>;
  current_period_end?: number;
  items: { price: string; quantity?: number; current_period_end?: number }[];
};

/** Stripe's API as the signer reads it: subscriptions and checkout sessions, by id. */
export function fakeStripe() {
  const subscriptions = new Map<string, FakeSubscription>();
  const sessions = new Map<string, Record<string, unknown>>();
  const asked: string[] = [];
  const state = { down: false, auth: [] as string[], methods: [] as string[] };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(url.pathname);
    state.auth.push(new Headers(init?.headers).get("authorization") ?? "");
    state.methods.push(init?.method ?? "GET");
    if (state.down) return new Response("down", { status: 502 });
    const sub = /^\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname);
    if (sub) {
      const found = subscriptions.get(decodeURIComponent(sub[1] ?? ""));
      if (!found)
        return Response.json(
          { error: { message: "No such subscription" } },
          { status: 404 },
        );
      return Response.json({
        id: found.id,
        object: "subscription",
        status: found.status,
        customer: found.customer ?? "cus_Test1",
        metadata: found.metadata ?? {},
        ...(found.current_period_end
          ? { current_period_end: found.current_period_end }
          : {}),
        items: {
          object: "list",
          data: found.items.map((item, index) => ({
            id: `si_${index}`,
            price: { id: item.price, object: "price" },
            quantity: item.quantity ?? 1,
            ...(item.current_period_end
              ? { current_period_end: item.current_period_end }
              : {}),
          })),
        },
      });
    }
    const session = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname);
    if (session) {
      const found = sessions.get(decodeURIComponent(session[1] ?? ""));
      return found
        ? Response.json(found)
        : Response.json(
            { error: { message: "No such session" } },
            { status: 404 },
          );
    }
    return Response.json({ error: { message: "Unknown" } }, { status: 404 });
  }) as typeof fetch;
  return { subscriptions, sessions, asked, state, fetch: fetcher };
}

export const CALLER_SECRET = "caller-secret-for-tests-0123456789abcdef";
export const ADMIN_TOKEN = "admin-token-for-tests-0123456789abcdef01";
export const BOARD_TOKEN = "board-token-for-tests-0123456789abcdef01";
export const PRICES = {
  price_team5: { plan: "team", seats: 1, max_agents: 5 },
  price_team10: { plan: "team", seats: 1, max_agents: 10 },
  price_agent: { plan: "agent", seats: 1 },
  price_phone: { addon: "phone" },
};
/** 1 Jan 2027, 09:00 UTC. */
export const START = Date.UTC(2027, 0, 1, 9, 0, 0);
export const DAY = 86_400_000;
export const PERIOD_END = Math.floor((START + 30 * DAY) / 1000);

export function setup(overrides: Partial<Env> = {}) {
  const key = throwawayKey();
  const legacy = throwawayKey();
  const stripe = fakeStripe();
  const clock = { now: START };
  const platform: Platform = { fetch: stripe.fetch, now: () => clock.now };
  const namespace = fakeNamespace(
    (state) => new LedgerObject(state, env, platform),
  );
  const env: Env = {
    LEDGER: namespace,
    LICENCE_SIGNING_KEY: key.seed,
    STRIPE_KEY: "rk_test_signer_read_only",
    CALLER_SECRET,
    ADMIN_TOKEN,
    BOARD_TOKEN,
    STRIPE_PRICES: JSON.stringify(PRICES),
    STRIPE_API: "https://stripe.test",
    RENEW_URL: "https://blackark.uk/checkin/renew/",
    GRACE_DAYS: "7",
    LEGACY_PUBLIC_KEYS: legacy.publicKey,
    LIMIT_LICENCE_PER_HOUR: "20",
    LIMIT_ROUTINE_PER_HOUR: "600",
    LIMIT_ADMIN_PER_DAY: "5",
    LIMIT_RESIGN_PER_DAY: "10",
    ADMIN_MAX_DAYS: "400",
    ...overrides,
  };
  const worker = createWorker(() => clock.now);

  /** A request as blackark.uk's check-in sends it: HMAC of "<time>.<nonce>.<body>". */
  async function sign(
    body: unknown,
    options: {
      secret?: string;
      time?: number;
      nonce?: string;
      admin?: string;
    } = {},
  ) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const time = String(options.time ?? Math.floor(clock.now / 1000));
    const nonce = options.nonce ?? randomBytes(18).toString("base64url");
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-ark-time": time,
      "x-ark-nonce": nonce,
      "x-ark-signature": await hmacHex(
        options.secret ?? CALLER_SECRET,
        `${time}.${nonce}.${text}`,
      ),
    };
    if (options.admin) headers.authorization = `Bearer ${options.admin}`;
    const response = await worker.fetch(
      new Request("https://blackark-signer.test/sign", {
        method: "POST",
        headers,
        body: text,
      }),
      env,
    );
    return {
      status: response.status,
      body: (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >,
    };
  }

  async function get(path: string, token?: string, method = "GET") {
    const response = await worker.fetch(
      new Request(`https://blackark-signer.test${path}`, {
        method,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
      env,
    );
    return {
      status: response.status,
      body: (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >,
    };
  }

  return { env, key, legacy, stripe, clock, sign, get, namespace };
}

export type Signer = ReturnType<typeof setup>;

/** A paid, active monthly subscription bought on the buy page by `customer`: two seats of Ark Team 5. */
export function paidSubscription(
  t: Signer,
  customer = "demo-shop",
  over: Partial<FakeSubscription> = {},
): FakeSubscription {
  const sub: FakeSubscription = {
    id: `sub_${customer.replace(/-/g, "")}`,
    status: "active",
    metadata: { customer_id: customer },
    items: [
      { price: "price_team5", quantity: 2, current_period_end: PERIOD_END },
    ],
    ...over,
  };
  t.stripe.subscriptions.set(sub.id, sub);
  return sub;
}

/** What blackark.uk's check-in sends for that subscription's licence. */
export function licenceRequest(
  sub: { id: string },
  customer = "demo-shop",
  over: Record<string, unknown> = {},
) {
  return {
    kind: "licence",
    customer,
    plan: "team",
    seats: 2,
    maxAgents: 5,
    addons: [],
    periodEnd: PERIOD_END,
    subscriptionId: sub.id,
    ...over,
  };
}
