/**
 * blackark.uk's check-in on Cloudflare (Move 2; Amgad's yes on 16 Dec 2026, #149): the Worker on the
 * route `blackark.uk/checkin/*`, answering every address the PHP on one.com answered, the same way,
 * so installed apps, the phone relay, Stripe and the Control Board change nothing.
 *
 * `createWorker` takes what differs between Cloudflare and the tests (the mail server's socket);
 * main.ts is the entry point wrangler.toml names.
 */
import { BRAND } from "./brand.gen";
import { fromBase64 } from "./crypto";
import { type Config, Ctx, type Handler } from "./ctx";
import { type Mailer, NO_MAILER, smtpMailer } from "./mail";
import { retentionSweep } from "./retention";
import { routes } from "./routes";
import { httpSigner, NO_SIGNER, type Signer } from "./signer";
import type {
  Connect,
  D1Database,
  ExecutionContext,
  Fetcher,
  ScheduledController,
} from "./workers";

export interface Env {
  DB: D1Database;
  /** Every setting that is not a secret, as JSON with config.php's names (README, "Settings"). */
  CHECKIN_CONFIG?: string | Record<string, unknown>;
  /** blackark-signer, as a service binding; or SIGNER_URL. SIGNER_SECRET is the shared HMAC key. */
  SIGNER?: Fetcher;
  SIGNER_URL?: string;
  SIGNER_SECRET?: string;
  /** BlackArk's mailbox at one.com, for the low-balance and trial emails. */
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  [secret: string]: unknown;
}

/** Secrets, each set with `wrangler secret put`, and the config.php setting each stands for. */
export const SECRETS: Record<string, string> = {
  STRIPE_WEBHOOK_SECRET: "stripe_webhook_secret",
  STRIPE_API_KEY: "stripe_api_key",
  STRIPE_METER_KEY: "stripe_meter_key",
  RELAY_SECRET: "relay_secret",
  BUY_LINK_SECRET: "buy_link_secret",
  EXPORT_SECRET: "export_secret",
  BOARD_SECRET: "board_secret",
  INTAKE_SECRET: "intake_secret",
  AUDIT_COPY_SECRET: "audit_copy_secret",
  ADMIN_PASSWORD_HASH: "admin_password_hash",
  ADMIN_LOCK_HASH: "admin_lock_hash",
  TRIAL_CODE_SECRET: "trial_code_secret",
};

/** The settings: CHECKIN_CONFIG, then each secret over it. */
export function configFromEnv(env: Env): Config {
  const raw = env.CHECKIN_CONFIG;
  const base =
    typeof raw === "string"
      ? raw.trim() === ""
        ? {}
        : JSON.parse(raw)
      : (raw ?? {});
  const config: Config = { ...(base as Config) };
  for (const [name, key] of Object.entries(SECRETS)) {
    const value = env[name];
    if (typeof value === "string" && value !== "") config[key] = value;
  }
  return config;
}

/** The public key blackark-signer must sign each kind with, from the settings. */
export function signerKeys(config: Config): {
  licence?: string;
  selfserve?: string;
} {
  const pick = (value: unknown) =>
    typeof value === "string" && fromBase64(value)?.length === 32
      ? value
      : undefined;
  return {
    licence: pick(config.license_public_key),
    selfserve: pick(config.selfserve_trial_public_key),
  };
}

export type Platform = {
  connect?: Connect;
  /** In tests: the settings, signer and mailer in place of the bindings. */
  config?: (env: Env) => Config;
  signer?: (config: Config) => Signer;
  mailer?: (config: Config) => Mailer;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: string) => void;
};

function brand(name: string): Response {
  const file = Object.hasOwn(BRAND, name) ? BRAND[name] : undefined;
  if (!file) return new Response("Not Found", { status: 404 });
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": file.type,
      "Cache-Control": "public, max-age=86400",
    },
  });
}

/** The handler for a path under /checkin/: "renew", "buy/link", "" for the receiver itself. */
export function route(pathname: string): { handler?: Handler; brand?: string } {
  if (!pathname.startsWith("/checkin")) return {};
  let rest = pathname.slice("/checkin".length);
  if (rest !== "" && !rest.startsWith("/")) return {};
  const asset = /^\/brand\/([A-Za-z0-9._-]+)$/.exec(rest);
  if (asset) return { brand: asset[1] };
  rest = rest.replace(/\/index\.php$/, "/").replace(/^\/+|\/+$/g, "");
  return { handler: Object.hasOwn(routes, rest) ? routes[rest] : undefined };
}

export function createWorker(platform: Platform = {}) {
  const contextFor = (request: Request, env: Env): Ctx => {
    const config = platform.config ? platform.config(env) : configFromEnv(env);
    const log = platform.log ?? ((line: string) => console.log(line));
    const signer = platform.signer
      ? platform.signer(config)
      : env.SIGNER || env.SIGNER_URL
        ? httpSigner({
            binding: env.SIGNER,
            url: env.SIGNER_URL,
            secret: env.SIGNER_SECRET ?? "",
            publicKeys: signerKeys(config),
            fetch: platform.fetch,
            log,
          })
        : NO_SIGNER;
    const mailer = platform.mailer
      ? platform.mailer(config)
      : platform.connect
        ? smtpMailer(platform.connect, {
            host: env.SMTP_HOST ?? "send.one.com",
            port: Number(env.SMTP_PORT ?? 465),
            user: env.SMTP_USER ?? "",
            password: env.SMTP_PASSWORD ?? "",
          })
        : NO_MAILER;
    const url = new URL(request.url);
    return new Ctx({
      config,
      db: env.DB,
      ip: request.headers.get("cf-connecting-ip") ?? "",
      secure:
        url.protocol === "https:" ||
        request.headers.get("x-forwarded-proto") === "https",
      signer,
      mailer,
      fetch: platform.fetch,
      now: platform.now,
      log,
    });
  };

  return {
    async fetch(
      request: Request,
      env: Env,
      context?: ExecutionContext,
    ): Promise<Response> {
      const found = route(new URL(request.url).pathname);
      if (found.brand !== undefined) return brand(found.brand);
      if (!found.handler)
        return new Response("Not Found", {
          status: 404,
          headers: { "Content-Type": "text/plain" },
        });
      const ctx = contextFor(request, env);
      try {
        const response = await found.handler(request, ctx);
        // The once-an-hour sweep rides on check-ins too, as on one.com (retention.ts).
        if (found.handler === routes[""] && response.status === 204) {
          const sweep = retentionSweep(ctx, { onlyIfDue: true }).catch(
            (error) =>
              ctx.log(
                `ark-retention: ${error instanceof Error ? error.message : error}`,
              ),
          );
          if (context) context.waitUntil(sweep);
          else await sweep;
        }
        return response;
      } catch (error) {
        ctx.log(
          `ark-checkin: ${error instanceof Error ? (error.stack ?? error.message) : error}`,
        );
        return new Response("", { status: 500 });
      }
    },

    /** The Cron Trigger: the retention sweep (task #24). */
    async scheduled(
      _controller: ScheduledController,
      env: Env,
      context?: ExecutionContext,
    ): Promise<void> {
      const ctx = contextFor(new Request("https://blackark.uk/checkin/"), env);
      const work = retentionSweep(ctx, { onlyIfDue: false });
      if (context) context.waitUntil(work);
      await work;
    },
  };
}
