/**
 * blackark.uk's check-in on Cloudflare (Move 2; Amgad's yes on 16 Dec 2026, #149): it answers
 * every address the PHP on one.com answered, the same way, so installed apps, the phone relay, Stripe
 * and the Control Board change nothing. blackark.uk's DNS stays at one.com (Amgad, 19 Dec 2026), whose
 * forward.php passes each request on (forwarded.ts).
 *
 * `createWorker` takes what differs between Cloudflare and the tests; main.ts is the entry point
 * wrangler.toml names.
 */
import { BRAND } from "./brand.gen";
import { type Config, Ctx, type Handler } from "./ctx";
import { type Caller, forwardedCaller } from "./forwarded";
import {
  blackarkMailer,
  graphApp,
  graphMailer,
  type Mailer,
  type SignIn,
} from "./mail";
import { retentionSweep } from "./retention";
import { routes } from "./routes";
import { makeSigner } from "./signer";
import type {
  D1Database,
  ExecutionContext,
  Fetcher,
  ScheduledController,
} from "./workers";

export interface Env {
  DB: D1Database;
  /** Every setting that is not a secret, as JSON with config.php's names. */
  CHECKIN_CONFIG?: string | Record<string, unknown>;
  /** The licence signer (infra/licence-signer), as a service binding; or `signer_url` in the settings. */
  SIGNER?: Fetcher;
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
  // The self-serve trial's own key: it signs only 7-day Ark Team trials (lib.ts selfserveShapeOk).
  SELFSERVE_TRIAL_SECRET_KEY: "selfserve_trial_secret_key",
  // Signs who really asked, on a request one.com passes on (forwarded.ts). Opens nothing else.
  FORWARD_SECRET: "forward_secret",
  // Asks blackark.uk's mail/ to send an email (mail.ts). Opens nothing else.
  MAIL_SECRET: "mail_secret",
  // Sends the emails through Microsoft Graph, with an app of its own (mail.ts). One missing: mail/ sends.
  MAIL_TENANT_ID: "mail_tenant_id",
  MAIL_CLIENT_ID: "mail_client_id",
  MAIL_CLIENT_SECRET: "mail_client_secret",
  // Not a secret, and needed only for a mailbox other than MAIL_SENDER_DEFAULT.
  MAIL_SENDER: "mail_sender",
  // The licence signer's CALLER_SECRET and ADMIN_TOKEN.
  SIGNER_SECRET: "signer_secret",
  SIGNER_ADMIN_TOKEN: "signer_admin_token",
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

export type Platform = {
  /** In tests: the settings and the mailer in place of the bindings. */
  config?: (env: Env) => Config;
  mailer?: (config: Config) => Mailer;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: string) => void;
  /** The PHP has no cron, so it also sweeps after a check-in, once an hour; the twin does the same. */
  sweepAfterCheckin?: boolean;
};

/** Larger than anything an endpoint takes (admin and board uploads included). */
const MAX_BODY = 4 * 1024 * 1024;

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

const MAIL_SENDER_DEFAULT = "no-reply@blackark.uk";

export function createWorker(platform: Platform = {}) {
  const signIn: SignIn = { current: null };
  const settings = (env: Env) =>
    platform.config ? platform.config(env) : configFromEnv(env);
  const contextFor = (
    config: Config,
    env: Env,
    caller: Caller,
    context?: ExecutionContext,
  ): Ctx => {
    const log = platform.log ?? ((line: string) => console.log(line));
    const signer = makeSigner({
      config,
      binding: env.SIGNER,
      fetch: platform.fetch,
      now: platform.now,
      log,
    });
    const app = graphApp(config);
    const mailer = platform.mailer
      ? platform.mailer(config)
      : app
        ? graphMailer({
            app,
            sender: String(config.mail_sender || MAIL_SENDER_DEFAULT),
            signIn,
            fetch: platform.fetch,
            now: platform.now,
          })
        : blackarkMailer({
            url: String(config.mail_url ?? ""),
            secret: String(config.mail_secret ?? ""),
            fetch: platform.fetch,
            now: platform.now,
          });
    return new Ctx({
      config,
      db: env.DB,
      ip: caller.ip,
      secure: caller.secure,
      signer,
      mailer,
      fetch: platform.fetch,
      now: platform.now,
      log,
      later: context ? (work) => context.waitUntil(work) : undefined,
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
      const config = settings(env);
      let caller: Caller = {
        ip: request.headers.get("cf-connecting-ip") ?? "",
        secure: new URL(request.url).protocol === "https:",
      };
      let asked = request;
      if (request.headers.has("x-ark-forward-signature")) {
        if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
          return new Response("", { status: 413 });
        const body = new Uint8Array(await request.arrayBuffer());
        const secret = config.forward_secret;
        const forwarded = await forwardedCaller(
          request,
          body,
          typeof secret === "string" ? secret : "",
          platform.now?.() ?? Math.floor(Date.now() / 1000),
        );
        if (forwarded === "refused") return new Response("", { status: 403 });
        if (forwarded !== "direct") caller = forwarded;
        asked = new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body: ["GET", "HEAD"].includes(request.method) ? undefined : body,
        });
      }
      const ctx = contextFor(config, env, caller, context);
      try {
        const answered = found.handler(asked, ctx);
        // Finished even if the caller hangs up: a payment is never left half handled.
        context?.waitUntil(answered.catch(() => undefined));
        const response = await answered;
        if (
          platform.sweepAfterCheckin &&
          found.handler === routes[""] &&
          response.status === 204
        ) {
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
      const ctx = contextFor(settings(env), env, { ip: "", secure: true });
      const work = retentionSweep(ctx, { onlyIfDue: false });
      if (context) context.waitUntil(work);
      await work;
    },
  };
}
