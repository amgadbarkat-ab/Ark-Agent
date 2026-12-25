/**
 * The board as a Cloudflare Worker (free plan): `fetch` serves the pages, `scheduled` runs the Cron
 * Triggers (wrangler.toml). Storage is D1 (`DB`); the nightly audit copy goes to R2 (`AUDIT_BUCKET`)
 * or to blackark.uk, as `AUDIT_COPY` says.
 *
 * Settings are plain vars in wrangler.toml; secrets are Worker secrets, set by COO with
 * `wrangler secret put NAME` (a hidden prompt), never in the repository or a chat.
 */
import { cloudflareAccess } from "./access";
import { assistantCases } from "./assistant-cases";
import { createBoard, type Extension, type FirstFactor } from "./board";
import { holidaysFrom } from "./business-hours";
import { casesExtension } from "./cases";
import {
  type AuditCopy,
  blackarkCopy,
  nightly,
  r2Copy,
  refreshSources,
} from "./cron";
import { appIntake, pollMailbox, SUPPORT_ADDRESS } from "./intake";
import {
  caseChat,
  type Desk,
  handOverUnanswered,
  liveChat,
  notifyWaiting,
  remindWaiting,
  sendAlerts,
  sweepChats,
  type Webhook,
} from "./livechat";
import { graphMailbox, graphSender } from "./mail";
import { manageExtension } from "./manage";
import { appOrders } from "./orders";
import { appReplies, type ReplyMailer } from "./replies";
import {
  checkinExport,
  githubIssues,
  type HealthSource,
  relayHealth,
  relayLines,
  type Sources,
  signerSignings,
} from "./sources";
import { d1Sql, type Sql } from "./sql";
import { stripeNotConnected, stripeReadOnly } from "./stripe";
import { sweepTraining, trainingExtension } from "./training";
import type {
  D1Database,
  ExecutionContext,
  R2Bucket,
  ScheduledController,
} from "./workers";

export type Env = {
  DB: D1Database;
  AUDIT_BUCKET?: R2Bucket;
  /** "Train your agents" packages: a private bucket of their own (training.ts). */
  TRAINING_BUCKET?: R2Bucket;
  // Vars (wrangler.toml).
  BOARD_PUBLIC_ORIGIN: string;
  FIRST_FACTOR?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CHECKIN_EXPORT_URL?: string;
  /** blackark.uk's checkin/board/, for managing customers (4 Dec 2026). */
  BOARD_ACTION_URL?: string;
  /**
   * The prices an owner may move a subscription to, as JSON: {"price_…": "Ark Team 10", …}. Price
   * ids are not secret.
   */
  STRIPE_PRICES?: string;
  RELAY_HEALTH_URL?: string;
  /** The relay's read-only list of lines, e.g. `https://blackark-phone.blackark.workers.dev/board/lines`. */
  RELAY_LINES_URL?: string;
  GITHUB_REPO?: string;
  SUPPORT_ADDRESS?: string;
  /** The mailbox read through Microsoft Graph: General@blackark.uk. */
  MAIL_USER?: string;
  /**
   * "on" once the Graph app also has Mail.Send (README, "Replies to customers"): staff replies then
   * go by email too. Anything else: replies reach only the app.
   */
  REPLY_EMAIL?: string;
  BOARD_HOLIDAYS?: string;
  AUDIT_COPY?: string;
  AUDIT_COPY_URL?: string;
  // Secrets (`wrangler secret put`).
  CHECKIN_EXPORT_SECRET?: string;
  INTAKE_SECRET?: string;
  STRIPE_READ_KEY?: string;
  GITHUB_TOKEN?: string;
  /** The Entra app that reads General@ (client credentials; README, "Support mailbox"). */
  MS_TENANT_ID?: string;
  MS_CLIENT_ID?: string;
  MS_CLIENT_SECRET?: string;
  AUDIT_COPY_SECRET?: string;
  /** The relay's BOARD_TOKEN: opens only its read-only GET /board/lines, never an admin action. */
  RELAY_BOARD_TOKEN?: string;
  /** The licence signer's record, e.g. `https://blackark-signer.blackark.workers.dev/board/signings`. */
  SIGNER_SIGNINGS_URL?: string;
  /** The signer's BOARD_TOKEN: opens only its read-only GET /board/signings; it can never sign. */
  SIGNER_BOARD_TOKEN?: string;
  /** Shared with blackark.uk's `board_secret`: its own, not the export's. */
  BOARD_SECRET?: string;
  /** A restricted Stripe key with Subscriptions, Invoices and Refunds (write). */
  STRIPE_WRITE_KEY?: string;
  /** The support bot's own: opens only /operator/chats (livechat.ts). At least 32 characters. */
  OPERATOR_TOKEN?: string;
  /** Where the board says that a chat waits: the event, an id and the time only. A var, https. */
  SUPPORT_WEBHOOK_URL?: string;
  /** Signs those notices. At least 32 characters. */
  SUPPORT_WEBHOOK_SECRET?: string;
};

/** The support bot's address and the secret that signs what it hears; null: nothing is sent. */
export function webhookFrom(env: Env): Webhook | null {
  const url = env.SUPPORT_WEBHOOK_URL ?? "";
  const secret = env.SUPPORT_WEBHOOK_SECRET ?? "";
  return /^https:\/\/[^\s/@]+(\/\S*)?$/.test(url) && secret.length >= 32
    ? { url, secret }
    : null;
}

/** The prices an owner may move a subscription to, from STRIPE_PRICES; none when it is not JSON. */
function pricesFrom(raw: string | undefined): Record<string, string> {
  try {
    const parsed = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([id, name]) =>
          /^price_[A-Za-z0-9_]+$/.test(id) && typeof name === "string",
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

const notConnected: HealthSource = {
  check: async () => ({ up: null, detail: "not connected" }),
};

function firstFactor(env: Env): FirstFactor {
  return env.FIRST_FACTOR === "access" ? "access" : "passkey";
}

function access(env: Env) {
  return env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD
    ? cloudflareAccess({
        teamDomain: env.CF_ACCESS_TEAM_DOMAIN,
        aud: env.CF_ACCESS_AUD,
      })
    : undefined;
}

export function sourcesFrom(env: Env): Sources {
  const secret = env.CHECKIN_EXPORT_SECRET ?? "";
  return {
    checkins:
      secret.length >= 32
        ? checkinExport({
            url:
              env.CHECKIN_EXPORT_URL ?? "https://blackark.uk/checkin/export/",
            secret,
          })
        : {
            load: async () => {
              throw new Error("not connected");
            },
          },
    relay: env.RELAY_HEALTH_URL
      ? relayHealth({ url: env.RELAY_HEALTH_URL })
      : notConnected,
    relayLines: relayLines({
      url: env.RELAY_LINES_URL || undefined,
      token: env.RELAY_BOARD_TOKEN || undefined,
    }),
    signings: signerSignings({
      url: env.SIGNER_SIGNINGS_URL || undefined,
      token: env.SIGNER_BOARD_TOKEN || undefined,
    }),
    issues: githubIssues({
      repo: env.GITHUB_REPO ?? "amgadbarkat-ab/Ark-Agent",
      token: env.GITHUB_TOKEN || undefined,
    }),
    billing: env.STRIPE_READ_KEY
      ? stripeReadOnly({ apiKey: env.STRIPE_READ_KEY })
      : stripeNotConnected,
  };
}

function auditCopy(env: Env): AuditCopy | null {
  if (env.AUDIT_COPY === "r2" && env.AUDIT_BUCKET)
    return r2Copy(env.AUDIT_BUCKET);
  if (
    env.AUDIT_COPY === "blackark" &&
    env.AUDIT_COPY_URL &&
    (env.AUDIT_COPY_SECRET ?? "").length >= 32
  ) {
    return blackarkCopy({
      url: env.AUDIT_COPY_URL,
      secret: env.AUDIT_COPY_SECRET as string,
    });
  }
  return null;
}

/** Replies by email: only with all four Graph settings AND REPLY_EMAIL "on" (Mail.Send granted). */
export function replyMailer(env: Env): ReplyMailer | null {
  if (
    env.REPLY_EMAIL !== "on" ||
    !env.MAIL_USER ||
    !env.MS_TENANT_ID ||
    !env.MS_CLIENT_ID ||
    !env.MS_CLIENT_SECRET
  )
    return null;
  return graphSender(
    {
      tenantId: env.MS_TENANT_ID,
      clientId: env.MS_CLIENT_ID,
      clientSecret: env.MS_CLIENT_SECRET,
      mailbox: env.MAIL_USER,
    },
    { replyTo: env.SUPPORT_ADDRESS || SUPPORT_ADDRESS },
  );
}

/**
 * Every five minutes, for the live chat: one nobody answered becomes a case first, so the assistant
 * is not told of it again; then the assistant's notices, the reminders and the emails still owed. Each goes on
 * whatever happened to the one before.
 */
export async function chatRounds(
  sql: Sql,
  env: Env,
  now: number,
  log: (line: string) => void,
): Promise<void> {
  const desk: Desk = {
    mailer: replyMailer(env),
    notify: env.MAIL_USER ?? null,
  };
  for (const [name, work] of [
    ["hand-over", () => handOverUnanswered(sql, now, desk, log)],
    ["notices", () => notifyWaiting(sql, webhookFrom(env), now)],
    ["reminders", () => remindWaiting(sql, now)],
    ["emails", () => sendAlerts(sql, desk, now, null, log)],
  ] as const)
    try {
      await work();
    } catch (error) {
      log(`control-board: live chat ${name} failed: ${(error as Error)?.name}`);
    }
}

export default {
  async fetch(
    request: Request,
    env: Env,
    context?: ExecutionContext,
  ): Promise<Response> {
    const sql = d1Sql(env.DB);
    const calendar = { holidays: holidaysFrom(env.BOARD_HOLIDAYS) };
    const githubRepo = env.GITHUB_REPO ?? "amgadbarkat-ab/Ark-Agent";
    const extensions: Extension[] = [
      casesExtension(sql, {
        githubRepo,
        calendar,
        mailer: replyMailer(env),
        chat: caseChat(sql),
      }),
      // Live chat (Amgad, 19 Dec 2026): the app's side needs INTAKE_SECRET, the bot's its own token.
      liveChat(sql, {
        secret:
          (env.INTAKE_SECRET ?? "").length >= 32 ? env.INTAKE_SECRET : null,
        operatorToken: env.OPERATOR_TOKEN ?? null,
        webhook: webhookFrom(env),
        mailer: replyMailer(env),
        notify: env.MAIL_USER ?? null,
        later: context ? (work) => context.waitUntil(work) : undefined,
      }),
      // Customer Support's assistant (24 Dec 2026): support cases only, with a key an owner made on the
      // Keys page, while the switch there is on.
      assistantCases(sql, { mailer: replyMailer(env) }),
      // "Train your agents" (Amgad, 19 Dec 2026): packages need INTAKE_SECRET and the bucket.
      trainingExtension(sql, {
        secret:
          (env.INTAKE_SECRET ?? "").length >= 32 ? env.INTAKE_SECRET : null,
        bucket: env.TRAINING_BUCKET ?? null,
      }),
      // Managing every customer (Amgad, 4 Dec 2026): blackark.uk and Stripe, owner and admin only.
      manageExtension({
        sql,
        blackark:
          (env.BOARD_SECRET ?? "").length >= 32
            ? {
                url:
                  env.BOARD_ACTION_URL ?? "https://blackark.uk/checkin/board/",
                secret: env.BOARD_SECRET as string,
              }
            : null,
        stripe: env.STRIPE_WRITE_KEY?.startsWith("rk_")
          ? { key: env.STRIPE_WRITE_KEY }
          : null,
        prices: pricesFrom(env.STRIPE_PRICES),
      }),
    ];
    if ((env.INTAKE_SECRET ?? "").length >= 32) {
      extensions.push(
        appIntake(sql, {
          secret: env.INTAKE_SECRET as string,
          calendar,
          // A new case from the app is announced to General@ (Amgad, 15 Dec 2026), by the same
          // sender as replies: only once REPLY_EMAIL is on.
          mailer: replyMailer(env),
          notify: env.MAIL_USER ?? null,
        }),
        appReplies(sql, { secret: env.INTAKE_SECRET as string }),
        appOrders(sql, { secret: env.INTAKE_SECRET as string }),
      );
    }
    const board = createBoard({
      sql,
      publicOrigin: env.BOARD_PUBLIC_ORIGIN,
      firstFactor: firstFactor(env),
      access: access(env),
      extensions,
    });
    return board.fetch(
      request,
      request.headers.get("cf-connecting-ip") ?? "unknown",
    );
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    context: ExecutionContext,
  ): Promise<void> {
    const sql = d1Sql(env.DB);
    const now = Date.now;
    const log = (line: string) => console.log(line);
    if (controller.cron === "*/10 * * * *") {
      context.waitUntil(refreshSources(sql, sourcesFrom(env), now));
    } else if (controller.cron === "*/5 * * * *") {
      context.waitUntil(chatRounds(sql, env, now(), log));
      if (
        !env.MAIL_USER ||
        !env.MS_TENANT_ID ||
        !env.MS_CLIENT_ID ||
        !env.MS_CLIENT_SECRET
      )
        return;
      const supportAddress = env.SUPPORT_ADDRESS ?? SUPPORT_ADDRESS;
      const mailbox = graphMailbox(
        {
          tenantId: env.MS_TENANT_ID,
          clientId: env.MS_CLIENT_ID,
          clientSecret: env.MS_CLIENT_SECRET,
          mailbox: env.MAIL_USER,
        },
        { supportAddress },
      );
      context.waitUntil(
        pollMailbox(sql, mailbox, now(), {
          supportAddress,
          calendar: { holidays: holidaysFrom(env.BOARD_HOLIDAYS) },
        })
          .catch((error: unknown) =>
            log(
              `control-board: the support mailbox could not be read: ${(error as Error)?.name}`,
            ),
          )
          .finally(() => mailbox.close()),
      );
    } else {
      context.waitUntil(sweepChats(sql, now()));
      context.waitUntil(sweepTraining(sql, env.TRAINING_BUCKET ?? null, now()));
      context.waitUntil(nightly(sql, auditCopy(env), now, log));
    }
  },
};
