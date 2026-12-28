/**
 * Help & support (#149; Amgad, 18 Nov 2026: in-app support is BlackArk's only support channel).
 *
 * WHAT IS SENT, and only after the person has seen it: their subject and words, whether it stops
 * their work, their language, this install's random id, the customer id, the app version, and the
 * proof that this is a real install of that customer: BlackArk's own signed trial file, activation
 * code or licence key, exactly as BlackArk issued it. Nothing the person wrote besides the request.
 *
 * DIAGNOSTICS, only when the person ticks them: the app version, the kind of system, and recent
 * warnings and errors, scrubbed (scrub.ts). Never conversations, mail, files or keys.
 *
 * BEFORE ACTIVATION (Amgad, 23 Nov 2026). On a desktop install that has no trial file, code or
 * licence yet, the person can still write: the request goes as customer "unverified", with this
 * install's random id, no proof, and an email address only if they choose to give one. blackark.uk
 * limits these to 3 a day per install and per address, and BlackArk's board marks the case
 * unverified.
 *
 * WHERE. blackark.uk/checkin/support/ checks the proof and forwards the request to BlackArk's
 * support board, which answers a case number. If it cannot be reached, the request waits here and
 * is sent again every hour with the same id, so it becomes one case, never two.
 *
 * REPLIES (Gap 3, Amgad 23 Nov 2026). BlackArk's answers come back the same way:
 * blackark.uk/checkin/support/replies/ takes this install's id and the same proof (none before
 * activation) and gives the replies to this install's cases. Nothing else is sent to ask, and the
 * replies are not kept here: each person sees only those to their own requests.
 *
 * LIVE CHAT (Amgad, 19 and 22 Dec 2026), for customers with 24/7 Priority Support.
 * blackark.uk/checkin/support/chat/ takes one message, or none to see what is new, with the same
 * proof, and checks itself that 24/7 support is paid. What goes: the person's words, their language,
 * the app version, the customer and install ids, and an id made here that keeps one person's chat
 * from a colleague's and says nothing about them. People at BlackArk answer. The chat is kept by BlackArk's board, not on this computer.
 *
 * NEWS (Amgad, 28 Dec 2026). While somebody has the app open it asks here every 20 seconds whether
 * BlackArk answered something they have not read, so the app can say so on any screen. BlackArk is
 * asked less often than that (the same two questions as above), and what is kept is only the time of
 * the newest answer each person has read.
 */
import { createHmac, randomUUID } from "node:crypto";
import { arch, release, type } from "node:os";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { supportRequests, supportSeen } from "../db/schema";
import {
  type InstallProof,
  installIdentity,
  preActivationInstallId,
} from "../trial/install-proof";
import type { RecentLogs } from "./scrub";

export const DEFAULT_SUPPORT_URL = "https://blackark.uk/checkin/support/";
const HOUR = 60 * 60 * 1000;
const PREVIEW_MS = 30 * 60 * 1000;
/** The customer id of a request from an install that is not activated yet. */
export const UNVERIFIED_CUSTOMER = "unverified";

export type SupportInput = {
  subject: string;
  message: string;
  urgent: boolean;
  includeDiagnostics: boolean;
  language: "el" | "en";
  /** Only before activation, and only if the person gives one: where BlackArk may answer. */
  contactEmail?: string | null;
  /**
   * Once activated: the signed-in person's own address, from their session (never from the
   * browser), so BlackArk's answer reaches them by email too (Amgad's test, 15 Dec 2026).
   */
  replyEmail?: string | null;
};

export type SupportProof = InstallProof;

/** Exactly what is sent, as the person sees it before sending. */
export type SupportPayload = {
  requestId: string;
  customerId: string;
  installId: string;
  appVersion: string;
  language: "el" | "en";
  subject: string;
  message: string;
  urgent: boolean;
  diagnostics: { appVersion: string; os: string; logs: string[] } | null;
  /** BlackArk's own proof of whose install this is; null before activation (customer "unverified"). */
  proof: SupportProof | null;
  /** Present only on a request sent before activation: the address the person gave, or null. */
  contactEmail?: string | null;
  /** Present only once activated: the signed-in person's own address, or null. */
  replyEmail?: string | null;
};

export type SupportRequestView = {
  id: string;
  subject: string;
  status: "queued" | "sent" | "refused";
  caseNumber: number | null;
  createdAt: string;
  sentAt: string | null;
  /** A sentence the app shows, when the last attempt did not work. */
  lastError: string | null;
  /** What was sent (or will be), exactly. */
  payload: SupportPayload;
};

/** One case of this install, as BlackArk's board gives it, with its replies. */
export type SupportReplyCase = {
  case: number;
  status: "new" | "open" | "waiting" | "solved" | "closed";
  replies: Array<{
    at: string;
    language: "el" | "en";
    text: string;
    english: string | null;
  }>;
};

/** One person's live chat with BlackArk, as the app shows it. */
export type SupportChatView = {
  /** none: nothing written yet. */
  status: "none" | "open" | "closed";
  /** The support case it became, if it did. */
  caseNumber: number | null;
  /** False: it can be read, and nothing new sent (24/7 support has ended, or the chat is closed). */
  canWrite: boolean;
  messages: Array<{
    id: string;
    at: string;
    from: "you" | "blackark";
    text: string;
  }>;
};
export type SupportChatMessage = { id: string; text: string };

/** What BlackArk answered and this person has not read yet: for each, when the newest answer came. */
export type SupportNews = {
  cases: Array<{ case: number; subject: string; at: string }>;
  chat: { at: string } | null;
};
/** The newest answer the person was shown, in a case of theirs or in the chat. */
export type SupportSeen = { case: number | "chat"; at: string };

/** Why the chat has no answer now, in a sentence for the person. */
export class SupportChatError extends Error {
  constructor(
    readonly status: 409 | 429 | 502,
    message: string,
  ) {
    super(message);
    this.name = "SupportChatError";
  }
}

const REPLIES_FRESH_MS = 2 * 60 * 1000;
const PRIORITY_FRESH_MS = 60 * 1000;
/** Whether the chat is this customer's is asked at most this often; sooner after no answer. */
const CHAT_FRESH_MS = 10 * 60 * 1000;
/** A case older than this is no longer watched for news; Help & support still shows its replies. */
const NEWS_CASE_MS = 90 * 24 * HOUR;
const CHAT_LIVELY_MS = 15 * 60 * 1000;
/** BlackArk did not say whose the chat is: watching for news asks again only after this. */
const NEWS_UNKNOWN_MS = 5 * 60 * 1000;

/** How long what is known of a person's chat holds, when only watching for an answer. */
function chatHoldsMs(chat: SupportChatView | null, at: number): number {
  if (!chat) return PRIORITY_FRESH_MS;
  if (chat.status !== "open") return CHAT_FRESH_MS;
  const last = Date.parse(chat.messages.at(-1)?.at ?? "");
  return at - last < CHAT_LIVELY_MS ? 15_000 : PRIORITY_FRESH_MS;
}

/**
 * 24/7 Priority Support (Amgad, 24 Nov 2026): the offer exactly as BlackArk sells it, this customer's
 * plan, and BlackArk's buy page. Bought in the person's browser through Stripe Checkout; this file
 * never sees a card or an amount being charged.
 */
export type PriorityOffer = {
  monthlyCents: number;
  vat: "excluded";
  scope: { el: string; en: string };
};
export type PriorityPlan = {
  /** active: 24/7 support is on. past_due: a renewal failed (not active). cancelled: ended. */
  status: "active" | "past_due" | "cancelled";
  startedAt: string;
  paidUntil: string | null;
};
export type PriorityView = {
  /** False before activation: BlackArk cannot tell whose install it is, so nothing can be ordered. */
  available: boolean;
  offer: PriorityOffer | null;
  plan: PriorityPlan | null;
  buyUrl: string | null;
  /** The live chat: not open, part of what 24/7 support offers, or this customer's. */
  chat: "off" | "offered" | "on";
  /** A sentence for the app when BlackArk could not be asked. */
  error: string | null;
};

/** BlackArk's answer, checked field by field; null when it is not one. */
export function readPriorityAnswer(
  raw: unknown,
): Omit<PriorityView, "available" | "error"> | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const offer = (body.offer ?? {}) as Record<string, unknown>;
  const scope = (offer.scope ?? {}) as Record<string, unknown>;
  const buyUrl = body.buyUrl;
  if (
    typeof offer.monthlyCents !== "number" ||
    !Number.isInteger(offer.monthlyCents) ||
    offer.monthlyCents <= 0 ||
    offer.vat !== "excluded" ||
    typeof scope.el !== "string" ||
    typeof scope.en !== "string" ||
    scope.el.length > 2000 ||
    scope.en.length > 2000 ||
    typeof buyUrl !== "string" ||
    buyUrl.length > 400 ||
    !buyUrl.startsWith("https://")
  )
    return null;
  let plan: PriorityPlan | null = null;
  if (body.plan !== null && body.plan !== undefined) {
    const p = body.plan as Record<string, unknown>;
    if (
      (p.status !== "active" &&
        p.status !== "past_due" &&
        p.status !== "cancelled") ||
      typeof p.startedAt !== "string" ||
      p.startedAt.length > 40
    )
      return null;
    plan = {
      status: p.status,
      startedAt: p.startedAt,
      paidUntil:
        typeof p.paidUntil === "string" && p.paidUntil.length <= 40
          ? p.paidUntil
          : null,
    };
  }
  return {
    offer: {
      monthlyCents: offer.monthlyCents,
      vat: "excluded",
      scope: { el: scope.el, en: scope.en },
    },
    plan,
    buyUrl,
    chat: body.chat === "on" || body.chat === "offered" ? body.chat : "off",
  };
}

export class SupportUnavailableError extends Error {
  constructor() {
    super(
      "Help & support needs this computer to be activated with a BlackArk trial or licence first.",
    );
    this.name = "SupportUnavailableError";
  }
}

type Row = typeof supportRequests.$inferSelect;

function view(row: Row): SupportRequestView {
  const payload = JSON.parse(row.body) as SupportPayload;
  return {
    id: row.id,
    subject: payload.subject,
    status: row.status as SupportRequestView["status"],
    caseNumber: row.caseNumber,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    lastError: row.lastError,
    payload,
  };
}

export function systemDescription(): string {
  const names: Record<string, string> = {
    Windows_NT: "Windows",
    Darwin: "macOS",
    Linux: "Linux",
  };
  return `${names[type()] ?? type()} ${release()} (${arch()})`;
}

export type SupportService = ReturnType<typeof createSupportService>;

export function createSupportService(
  database: Database,
  options: {
    version: string;
    logs?: RecentLogs;
    url?: string;
    /** Where the replies are asked for; by default `url` with "replies/" after it. */
    repliesUrl?: string;
    /** Where 24/7 Priority Support is asked for; by default `url` with "priority/" after it. */
    priorityUrl?: string;
    /**
     * This server's own secret: the live chat's id for each person is made with it, so nobody else
     * can work out a colleague's. Without it there is no live chat.
     */
    secret?: string;
    /** Where the live chat goes; by default `url` with "chat/" after it. */
    chatUrl?: string;
    /**
     * A desktop install, where activation is required: with no trial or licence yet, a request
     * still goes, unverified. Elsewhere Help & support needs BlackArk's proof, as before.
     */
    beforeActivation?: boolean;
    fetch?: typeof fetch;
    now?: () => Date;
    system?: () => string;
  },
) {
  const send = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const url = options.url ?? DEFAULT_SUPPORT_URL;
  const repliesUrl =
    options.repliesUrl ?? `${url.replace(/\/+$/, "")}/replies/`;
  const priorityUrl =
    options.priorityUrl ?? `${url.replace(/\/+$/, "")}/priority/`;
  const chatUrl = options.chatUrl ?? `${url.replace(/\/+$/, "")}/chat/`;
  let priorityCache: {
    at: number;
    answer: Omit<PriorityView, "available" | "error">;
  } | null = null;
  /** When blackark.uk last did not say whether the chat is this customer's. */
  let chatUnknownAt = Number.NEGATIVE_INFINITY;
  /** Who has a chat to read although no new one can start, asked as often as the plan is. */
  const chatsLeft = new Map<string, { at: number; has: boolean }>();
  /** The last answer, for two minutes: blackark.uk allows each install 60 asks an hour. */
  let replyCache: { at: number; cases: SupportReplyCase[] } | null = null;
  /** When the replies were last asked for only to look for news, answered or not. */
  let newsAskedAt = Number.NEGATIVE_INFINITY;
  /** Each person's chat as it last came, and when it was asked for; null when no answer came. */
  const chatLooks = new Map<
    string,
    { at: number; chat: SupportChatView | null }
  >();
  const system = options.system ?? systemDescription;
  /** What each person was shown, kept 30 minutes, so what they send is exactly what they read. */
  const previews = new Map<
    string,
    { userId: string; payload: SupportPayload; at: number }
  >();

  function sameRequest(payload: SupportPayload, input: SupportInput): boolean {
    return (
      (payload.contactEmail ?? null) === contactOf(input) &&
      payload.subject === input.subject.trim() &&
      payload.message === input.message.trim() &&
      payload.urgent === input.urgent &&
      payload.language === input.language &&
      (payload.diagnostics !== null) === input.includeDiagnostics
    );
  }

  function contactOf(input: SupportInput): string | null {
    return input.contactEmail?.trim() || null;
  }

  /** This install's own random id before activation, made once. */
  const unverifiedInstallId = () => preActivationInstallId(database);

  async function build(
    input: SupportInput,
    requestId: string,
  ): Promise<SupportPayload> {
    const who = await installIdentity(database);
    if (!who && !options.beforeActivation) throw new SupportUnavailableError();
    const unverified = who === null;
    return {
      requestId,
      customerId: who?.customerId ?? UNVERIFIED_CUSTOMER,
      installId: who?.installId ?? (await unverifiedInstallId()),
      appVersion: options.version,
      language: input.language,
      subject: input.subject.trim(),
      message: input.message.trim(),
      urgent: input.urgent,
      diagnostics: input.includeDiagnostics
        ? {
            appVersion: options.version,
            os: system().slice(0, 80),
            logs: options.logs?.lines(now().getTime(), 50) ?? [],
          }
        : null,
      proof: who?.proof ?? null,
      // Before activation, the address the person typed; after, the one they sign in with.
      ...(unverified
        ? { contactEmail: contactOf(input) }
        : { replyEmail: input.replyEmail?.trim() || null }),
    };
  }

  /** One attempt. Updates the row; never throws. */
  async function deliver(row: Row): Promise<Row> {
    let update: Partial<Row>;
    try {
      const response = await send(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: row.body,
        signal: AbortSignal.timeout(20_000),
      });
      const answer = (await response.json().catch(() => ({}))) as {
        case?: unknown;
      };
      if (response.ok && typeof answer.case === "number") {
        update = {
          status: "sent",
          caseNumber: answer.case,
          sentAt: now(),
          lastError: null,
        };
      } else if (
        response.status === 400 ||
        response.status === 403 ||
        response.status === 413
      ) {
        update = {
          status: "refused",
          lastError:
            "BlackArk did not accept this request. Please contact BlackArk another way.",
        };
      } else {
        update = {
          lastError:
            response.status === 429
              ? "Too many requests today. It will be sent again later."
              : "BlackArk could not be reached. It will be sent again.",
        };
      }
    } catch {
      update = {
        lastError: "BlackArk could not be reached. It will be sent again.",
      };
    }
    const [saved] = await database
      .update(supportRequests)
      .set({ ...update, attempts: row.attempts + 1 })
      .where(eq(supportRequests.id, row.id))
      .returning();
    return saved ?? row;
  }

  return {
    /** Whether this install can send a request at all (it needs BlackArk's proof, or a desktop install). */
    async available(): Promise<boolean> {
      return (
        options.beforeActivation === true ||
        (await installIdentity(database)) !== null
      );
    },

    /** Whether a request from here names a customer, with BlackArk's proof; false before activation. */
    async verified(): Promise<boolean> {
      return (await installIdentity(database)) !== null;
    },

    /** Exactly what would be sent, for the person to read first. */
    async preview(
      userId: string,
      input: SupportInput,
    ): Promise<SupportPayload> {
      const payload = await build(input, randomUUID());
      const at = now().getTime();
      for (const [id, kept] of previews)
        if (at - kept.at > PREVIEW_MS) previews.delete(id);
      previews.set(payload.requestId, { userId, payload, at });
      return payload;
    },

    /**
     * Keeps the request, then tries to send it once now. With the id of the preview the person
     * read, it sends that very payload; otherwise it builds one the same way.
     */
    async submit(
      userId: string,
      input: SupportInput,
      previewId?: string,
    ): Promise<SupportRequestView> {
      const shown = previewId ? previews.get(previewId) : undefined;
      const payload =
        shown && shown.userId === userId && sameRequest(shown.payload, input)
          ? shown.payload
          : await build(input, randomUUID());
      if (previewId) previews.delete(previewId);
      const [row] = await database
        .insert(supportRequests)
        .values({
          id: payload.requestId,
          userId,
          body: JSON.stringify(payload),
        })
        .returning();
      if (!row) throw new Error("The request could not be kept.");
      return view(await deliver(row));
    },

    /** This person's requests on this install, newest first. */
    async list(userId: string): Promise<SupportRequestView[]> {
      const rows = await database
        .select()
        .from(supportRequests)
        .where(eq(supportRequests.userId, userId))
        .orderBy(desc(supportRequests.createdAt))
        .limit(50);
      return rows.map(view);
    },

    /**
     * BlackArk's replies to this person's own requests, by case number; null when they cannot be
     * fetched now (not activated where that is needed, or blackark.uk not reachable).
     */
    async replies(userId: string): Promise<SupportReplyCase[] | null> {
      const mine = new Set(
        (await this.list(userId))
          .map((one) => one.caseNumber)
          .filter((number): number is number => number !== null),
      );
      if (mine.size === 0) return [];
      const at = now().getTime();
      if (!replyCache || at - replyCache.at > REPLIES_FRESH_MS) {
        const who = await installIdentity(database);
        if (!who && !options.beforeActivation) return null;
        try {
          const response = await send(repliesUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              customerId: who?.customerId ?? UNVERIFIED_CUSTOMER,
              installId: who?.installId ?? (await unverifiedInstallId()),
              proof: who?.proof ?? null,
            }),
            signal: AbortSignal.timeout(20_000),
          });
          const answer = (await response.json().catch(() => null)) as {
            cases?: unknown;
          } | null;
          if (!response.ok || !Array.isArray(answer?.cases)) return null;
          replyCache = { at, cases: readReplyCases(answer.cases) };
        } catch {
          return null;
        }
      }
      return replyCache.cases.filter((one) => mine.has(one.case));
    },

    /**
     * 24/7 Priority Support: the offer, this customer's plan and the buy page. Only an activated
     * install can ask (BlackArk must know whose it is); `fresh` asks again even within the minute,
     * after the person comes back from paying.
     */
    async priority(fresh = false): Promise<PriorityView> {
      const who = await installIdentity(database);
      if (!who)
        return {
          available: false,
          offer: null,
          plan: null,
          buyUrl: null,
          chat: "off",
          error: null,
        };
      const at = now().getTime();
      if (!fresh && priorityCache && at - priorityCache.at < PRIORITY_FRESH_MS)
        return { available: true, ...priorityCache.answer, error: null };
      try {
        const response = await send(priorityUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            customerId: who.customerId,
            installId: who.installId,
            proof: who.proof,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const answer = response.ok
          ? readPriorityAnswer(await response.json().catch(() => null))
          : null;
        if (answer) {
          priorityCache = { at, answer };
          return { available: true, ...answer, error: null };
        }
      } catch {
        // Not reachable: said below.
      }
      return {
        available: true,
        ...(priorityCache?.answer ?? {
          offer: null,
          plan: null,
          buyUrl: null,
          chat: "off" as const,
        }),
        error: "BlackArk could not be reached. Try again in a few minutes.",
      };
    },

    /**
     * Whether the chat is shown: open, and this customer has 24/7 Priority Support; or, once that has
     * ended, while this person still has a chat to read. Only for what the screens show; blackark.uk
     * checks it again on every message.
     */
    async chatAvailable(userId: string): Promise<boolean> {
      if (!options.secret) return false;
      const at = now().getTime();
      const asked =
        (priorityCache && at - priorityCache.at < CHAT_FRESH_MS) ||
        at - chatUnknownAt < PRIORITY_FRESH_MS;
      if (!asked && (await this.priority()).error) chatUnknownAt = at;
      const answer = priorityCache?.answer;
      if (answer?.chat === "on") return true;
      // Never had it, so there is nothing to read.
      if (!answer?.plan) return false;
      const left = chatsLeft.get(userId);
      if (left && at - left.at < CHAT_FRESH_MS) return left.has;
      const has = await this.chat(userId, "en")
        .then((chat) => chat.status !== "none")
        .catch(() => left?.has ?? false);
      if (chatsLeft.size > 1000) chatsLeft.clear();
      chatsLeft.set(userId, { at, has });
      return has;
    },

    /**
     * The person's live chat; with a message, that message is sent first. Its id makes sending it
     * again after a lost answer the same message.
     */
    async chat(
      userId: string,
      language: "el" | "en",
      message: SupportChatMessage | null = null,
    ): Promise<SupportChatView> {
      const who = await installIdentity(database);
      if (!who) throw new SupportUnavailableError();
      const secret = options.secret;
      if (!secret)
        throw new SupportChatError(409, "The chat is not available here.");
      let status = 0;
      let answer: unknown = null;
      try {
        const response = await send(chatUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            customerId: who.customerId,
            installId: who.installId,
            person: createHmac("sha256", secret)
              .update(`support-chat:${who.installId}:${userId}`)
              .digest("hex"),
            language,
            appVersion: options.version,
            proof: who.proof,
            message,
          }),
          signal: AbortSignal.timeout(20_000),
        });
        status = response.status;
        answer = await response.json().catch(() => null);
      } catch {
        // Not reachable: said below.
      }
      if (status === 429)
        throw new SupportChatError(
          429,
          "That is many messages in a short time. Wait a few minutes, then try again.",
        );
      if (status === 402)
        throw new SupportChatError(
          409,
          "The chat comes with 24/7 Priority Support, which is not active now. Use Write to BlackArk instead.",
        );
      if (status === 503)
        throw new SupportChatError(
          502,
          "The chat is not open now. Use Write to BlackArk instead.",
        );
      if (status === 400 || status === 403)
        throw new SupportChatError(
          409,
          "BlackArk did not accept this message. Use Write to BlackArk instead.",
        );
      const view = status === 200 ? readChatAnswer(answer) : null;
      if (!view)
        throw new SupportChatError(
          502,
          "BlackArk could not be reached. Check the internet connection and try again.",
        );
      if (chatLooks.size > 1000) chatLooks.clear();
      chatLooks.set(userId, { at: now().getTime(), chat: view });
      return view;
    },

    /** What BlackArk answered this person and they have not read. Never throws for BlackArk's sake. */
    async news(userId: string): Promise<SupportNews> {
      const at = now().getTime();
      const mine = (await this.list(userId)).filter(
        (one) =>
          one.caseNumber !== null &&
          one.sentAt !== null &&
          at - Date.parse(one.sentAt) < NEWS_CASE_MS,
      );
      if (mine.length > 0 && at - newsAskedAt > REPLIES_FRESH_MS) {
        newsAskedAt = at;
        await this.replies(userId);
      }
      const chat = await this.lookAtChat(userId);
      const seen = new Map(
        (
          await database
            .select()
            .from(supportSeen)
            .where(eq(supportSeen.userId, userId))
        ).map((row) => [row.thing, row.seenAt.getTime()]),
      );
      const unread = (thing: string, time: string | undefined) =>
        time !== undefined &&
        Date.parse(time) > (seen.get(thing) ?? Number.NEGATIVE_INFINITY);
      // Only a person's answer: the automatic ones ("a…") come at once, under what was written.
      const answered = chat?.messages.findLast((one) => one.id.startsWith("r"));
      return {
        cases: mine.flatMap((one) => {
          const newest = newestReply(
            replyCache?.cases.find((other) => other.case === one.caseNumber),
          );
          return newest && unread(`case:${one.caseNumber}`, newest)
            ? [
                {
                  case: one.caseNumber as number,
                  subject: one.subject,
                  at: newest,
                },
              ]
            : [];
        }),
        chat:
          answered && unread("chat", answered.at) ? { at: answered.at } : null,
      };
    },

    /** This person's chat, asked for again only when what is known no longer holds. */
    async lookAtChat(userId: string): Promise<SupportChatView | null> {
      const at = now().getTime();
      const known = chatLooks.get(userId);
      const told = priorityCache && at - priorityCache.at < CHAT_FRESH_MS;
      if (!told && at - chatUnknownAt < NEWS_UNKNOWN_MS)
        return known?.chat ?? null;
      if (!(await this.chatAvailable(userId))) return null;
      if (known && at - known.at < chatHoldsMs(known.chat, at))
        return known.chat;
      chatLooks.set(userId, { at, chat: known?.chat ?? null });
      return this.chat(userId, "en").catch(() => known?.chat ?? null);
    },

    /** The person was shown the answers up to this one. An earlier one changes nothing. */
    async markSeen(userId: string, seen: SupportSeen): Promise<void> {
      await database
        .insert(supportSeen)
        .values({
          userId,
          thing: seen.case === "chat" ? "chat" : `case:${seen.case}`,
          seenAt: new Date(seen.at),
        })
        .onConflictDoUpdate({
          target: [supportSeen.userId, supportSeen.thing],
          set: {
            seenAt: sql`greatest(${supportSeen.seenAt}, excluded.seen_at)`,
          },
        });
    },

    /** Sends every waiting request again. Returns how many were sent. */
    async retry(): Promise<number> {
      const waiting = await database
        .select()
        .from(supportRequests)
        .where(and(eq(supportRequests.status, "queued")));
      let sent = 0;
      for (const row of waiting) {
        if ((await deliver(row)).status === "sent") sent += 1;
      }
      return sent;
    },

    /** Every hour, and a minute after start. Returns the stop function. */
    startRetries(): () => void {
      let stopped = false;
      const tick = async () => {
        if (stopped) return;
        try {
          await this.retry();
        } catch (error) {
          console.error(
            JSON.stringify({
              type: "support-retry-failed",
              errorName: (error as Error)?.name,
            }),
          );
        }
      };
      const first = setTimeout(tick, 60_000);
      const every = setInterval(tick, HOUR);
      first.unref?.();
      every.unref?.();
      return () => {
        stopped = true;
        clearTimeout(first);
        clearInterval(every);
      };
    },
  };
}

/** Only a well-formed chat, whatever blackark.uk answered. */
function readChatAnswer(raw: unknown): SupportChatView | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.messages)) return null;
  const chat = (body.chat ?? null) as Record<string, unknown> | null;
  return {
    status:
      chat === null ? "none" : chat.status === "closed" ? "closed" : "open",
    caseNumber: typeof chat?.case === "number" ? chat.case : null,
    canWrite: body.canWrite === true,
    messages: body.messages.slice(-200).flatMap((one) => {
      const m = (one ?? {}) as Record<string, unknown>;
      if (
        typeof m.id !== "string" ||
        m.id.length > 20 ||
        typeof m.at !== "string" ||
        Number.isNaN(Date.parse(m.at)) ||
        typeof m.text !== "string" ||
        m.text.length > 40_000 ||
        (m.from !== "customer" && m.from !== "blackark")
      )
        return [];
      const from: SupportChatView["messages"][number]["from"] =
        m.from === "customer" ? "you" : m.from;
      return [{ id: m.id, at: m.at, from, text: m.text }];
    }),
  };
}

/** When the newest reply to a case came. */
function newestReply(one: SupportReplyCase | undefined): string | undefined {
  return one?.replies
    .map((reply) => reply.at)
    .filter((at) => !Number.isNaN(Date.parse(at)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
}

const STATUSES = new Set(["new", "open", "waiting", "solved", "closed"]);

/** Only well-formed cases and replies, whatever blackark.uk answered. */
function readReplyCases(raw: unknown[]): SupportReplyCase[] {
  const text = (value: unknown, max: number) =>
    typeof value === "string" && value.length <= max ? value : null;
  const out: SupportReplyCase[] = [];
  for (const one of raw.slice(0, 20)) {
    if (!one || typeof one !== "object") continue;
    const row = one as Record<string, unknown>;
    if (typeof row.case !== "number" || !Array.isArray(row.replies)) continue;
    out.push({
      case: row.case,
      status: (STATUSES.has(String(row.status))
        ? row.status
        : "open") as SupportReplyCase["status"],
      replies: row.replies.slice(0, 50).flatMap((reply) => {
        const r = (reply ?? {}) as Record<string, unknown>;
        const body = text(r.text, 40_000);
        const at = text(r.at, 40);
        if (body === null || at === null) return [];
        return [
          {
            at,
            language: r.language === "el" ? ("el" as const) : ("en" as const),
            text: body,
            english: text(r.english, 40_000),
          },
        ];
      }),
    });
  }
  return out;
}
