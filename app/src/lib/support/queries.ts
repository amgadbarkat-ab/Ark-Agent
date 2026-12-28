import { queryOptions } from "@tanstack/react-query";
import { client, tryClient } from "@/lib/client";

/**
 * Help & support (#149): the person's requests to BlackArk from this computer.
 *
 * `payload` is exactly what was (or will be) sent, so the screen can show it again. The proof in it
 * is BlackArk's own signed trial file or licence key, as BlackArk issued it; before activation there
 * is none, the customer is "unverified", and the person may have given an email address.
 */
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
  proof:
    | { kind: "profile"; profile: string; signature: string }
    | { kind: "code"; payload: string; signature: string }
    | null;
  /** Only on a request sent before activation: the address the person gave, or null. */
  contactEmail?: string | null;
  /** Once activated: the signed-in person's own address, where the answer also goes. */
  replyEmail?: string | null;
};

export type SupportRequest = {
  id: string;
  subject: string;
  /** queued: not sent yet, sent again every hour; sent: BlackArk opened a case; refused: not taken. */
  status: "queued" | "sent" | "refused";
  caseNumber: number | null;
  createdAt: string;
  sentAt: string | null;
  lastError: string | null;
  payload: SupportPayload;
};

export type SupportState = {
  /** False until this computer is activated with a BlackArk trial or licence. */
  available: boolean;
  /**
   * False before activation (Amgad, 23 Nov 2026): a request still goes, but BlackArk cannot tell whose
   * computer it is, so the person may give an email address. Absent from an older server: true.
   */
  verified?: boolean;
  requests: SupportRequest[];
};

/** One of the person's cases, as BlackArk's board gives it back, with BlackArk's replies (Gap 3). */
export type SupportReplyCase = {
  case: number;
  status: "new" | "open" | "waiting" | "solved" | "closed";
  replies: Array<{
    at: string;
    /** The customer's language, which the reply is written in; `english` is the copy below it. */
    language: "el" | "en";
    text: string;
    english: string | null;
  }>;
};

export const supportKeys = {
  all: ["support"] as const,
  state: ["support", "state"] as const,
  replies: ["support", "replies"] as const,
  priority: ["support", "priority"] as const,
  chat: ["support", "chat"] as const,
  chatAvailable: ["support", "chat-available"] as const,
  news: ["support", "news"] as const,
};

/** What BlackArk answered and this person has not read: when the newest answer came, for each. */
export type SupportNews = {
  cases: Array<{ case: number; subject: string; at: string }>;
  chat: { at: string } | null;
};

/**
 * The answers not read yet (Amgad, 28 Dec 2026), looked for while the app is open; null when this
 * server does not say. Our own server decides how often BlackArk itself is asked.
 */
export function supportNewsQueryOptions() {
  return queryOptions({
    queryKey: supportKeys.news,
    queryFn: async (): Promise<SupportNews | null> => {
      const response = await tryClient("/api/support/news").catch(() => null);
      if (response?.status !== 200) return null;
      return ((await response.json()) as { news: SupportNews }).news;
    },
    refetchInterval: 20_000,
    // Nothing is asked while the window is hidden, so what came meanwhile shows on coming back.
    refetchOnWindowFocus: true,
  });
}

/**
 * The person's live chat with BlackArk (Amgad, 19 and 22 Dec 2026), with 24/7 Priority Support. Only
 * they see it. `blackark` is a person at BlackArk.
 */
export type SupportChat = {
  status: "none" | "open" | "closed";
  /** The support case it became, if it did. */
  caseNumber: number | null;
  /** False: it can be read, and nothing new sent. */
  canWrite: boolean;
  messages: Array<{
    id: string;
    at: string;
    from: "you" | "blackark";
    text: string;
  }>;
};

const CHAT_LIVELY_MS = 2 * 60 * 1000;
const CHAT_QUIET_MS = 15 * 60 * 1000;

/**
 * The live chat. `watching` while it is on screen: asked every 5 seconds just after a message, every
 * 20 for a quarter of an hour, then once a minute; otherwise once, for the line that says BlackArk answered.
 */
export function supportChatQueryOptions(
  language: "el" | "en",
  watching: boolean,
) {
  return queryOptions({
    queryKey: supportKeys.chat,
    queryFn: (): Promise<SupportChat> =>
      client(`/api/support/chat?language=${language}`, "chat", {
        fallback: "BlackArk could not be reached.",
      }),
    retry: false,
    refetchInterval: (query) => {
      if (!watching) return false;
      const last = query.state.data?.messages.at(-1);
      const age = last ? Date.now() - Date.parse(last.at) : 0;
      if (last && age < CHAT_LIVELY_MS) return 5_000;
      return age < CHAT_QUIET_MS ? 20_000 : 60_000;
    },
  });
}

/**
 * Whether the chat is shown: open, and with 24/7 Priority Support paid; or while this person has a
 * chat to read. False when it is not known, so nothing is shown that might not answer.
 */
export function supportChatAvailableQueryOptions() {
  return queryOptions({
    queryKey: supportKeys.chatAvailable,
    queryFn: async (): Promise<boolean> => {
      const response = await tryClient("/api/support/chat/available").catch(
        () => null,
      );
      if (response?.status !== 200) return false;
      return (
        ((await response.json()) as { available?: unknown }).available === true
      );
    },
    staleTime: 60_000,
  });
}

/**
 * 24/7 Priority Support (Amgad, 24 Nov 2026): the offer as BlackArk sells it, in Greek and English,
 * this customer's plan, and BlackArk's buy page (Stripe Checkout, in the browser).
 */
export type PriorityState = {
  /** False before activation: nothing can be ordered until BlackArk knows whose computer it is. */
  available: boolean;
  offer: {
    monthlyCents: number;
    vat: "excluded";
    scope: { el: string; en: string };
  } | null;
  plan: {
    status: "active" | "past_due" | "cancelled";
    startedAt: string;
    paidUntil: string | null;
  } | null;
  buyUrl: string | null;
  /** The live chat: not open, part of the offer, or this customer's. Absent from an older server. */
  chat?: "off" | "offered" | "on";
  error: string | null;
};

/** The requests, or null when this server does not offer Help & support. */
export function supportStateQueryOptions() {
  return queryOptions({
    queryKey: supportKeys.state,
    queryFn: async (): Promise<SupportState | null> => {
      const response = await tryClient("/api/support").catch(() => null);
      if (response?.status !== 200) return null;
      return (await response.json()) as SupportState;
    },
  });
}

/**
 * BlackArk's replies to the person's own requests, by case; null when they cannot be fetched now
 * (an older server, not activated, or blackark.uk not reachable). Asked again every five minutes
 * while the screen is open.
 */
export function supportRepliesQueryOptions() {
  return queryOptions({
    queryKey: supportKeys.replies,
    queryFn: async (): Promise<SupportReplyCase[] | null> => {
      const response = await tryClient("/api/support/replies").catch(
        () => null,
      );
      if (response?.status !== 200) return null;
      const body = (await response.json()) as {
        available: boolean;
        cases: SupportReplyCase[];
      };
      return body.available ? body.cases : null;
    },
    refetchInterval: 5 * 60 * 1000,
  });
}

/** 24/7 Priority Support, or null when this server does not offer it. Watched while not active. */
export function supportPriorityQueryOptions() {
  return queryOptions({
    queryKey: supportKeys.priority,
    queryFn: async (): Promise<PriorityState | null> => {
      const response = await tryClient("/api/support/priority").catch(
        () => null,
      );
      if (response?.status !== 200) return null;
      return (await response.json()) as PriorityState;
    },
    // After ordering in the browser, "active" shows without a reload.
    refetchInterval: (query) =>
      query.state.data?.available && query.state.data.plan?.status !== "active"
        ? 60_000
        : false,
  });
}
