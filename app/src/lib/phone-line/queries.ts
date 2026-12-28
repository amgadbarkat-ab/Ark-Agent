import { queryOptions } from "@tanstack/react-query";
import { client } from "@/lib/client";

/** The business's phone line (#109), as an administrator sees it. Never the token or the key. */
export type PhoneLineHours = Partial<
  Record<"0" | "1" | "2" | "3" | "4" | "5" | "6", { from: string; to: string }>
>;

export type PhoneLine = {
  /** "line" for the first number; each further number has its own (Amgad, 4 Dec 2026). */
  id: string;
  /** The administrator's label for the number, such as "Reception". */
  name: string;
  relayUrl: string;
  agentId: string;
  /** Everyone who answers this number; each new call goes to the least busy. */
  agentIds: string[];
  speechModel: string;
  voice: string;
  greeting: string;
  /** Missing on servers before v0.1.74. */
  afterHoursGreeting?: string | null;
  centreInfo?: string | null;
  hours: PhoneLineHours | null;
  enabled: boolean;
  status: "connected" | "connecting" | "off" | "refused";
  problem: string | null;
  /** The prepaid phone balance (v0.1.47) as the relay last reported it. Null: not billed. */
  balance: PhoneBalance | null;
  /** BlackArk said no phone balance pays for this line. Missing on servers before v0.1.83. */
  unbilled?: boolean;
};

export type PhoneBalance = {
  /** 1/1000 euro, excl. VAT. */
  balanceMils: number;
  state: "ok" | "low" | "empty";
  minutesLeftAtLeast: number;
  topUpUrl: string;
  receivedAt: string;
  /** This month's calls (v0.1.83): charged minutes, and what they took from the balance. */
  month?: { minutes: number; mils: number };
};

export type PhoneCall = {
  id: string;
  /** Which number it came in on, and who answered; null for calls before several numbers. */
  lineId: string | null;
  agentId: string | null;
  /** The other end: the caller, or the number an outgoing call dialled. */
  fromNumber: string;
  /** v0.1.72; absent from servers before it. */
  direction?: "incoming" | "outgoing";
  startedAt: string;
  durationSeconds: number | null;
  /** What the balance paid for the call, 1/1000 euro. Missing on servers before v0.1.83. */
  costMils?: number | null;
  outcome: string;
  summary: string;
  callback: {
    name: string;
    number: string;
    reason: string;
    done: boolean;
  } | null;
};

export const phoneLineKeys = {
  all: ["phone-line"] as const,
  line: () => [...phoneLineKeys.all, "line"] as const,
  calls: () => [...phoneLineKeys.all, "calls"] as const,
  numbers: () => [...phoneLineKeys.all, "numbers"] as const,
};

/** A further number ordered from BlackArk (Amgad, 4 Dec 2026). Never its token. */
export type PhoneNumberOrder = {
  id: string;
  status: "setting_up" | "ready" | "cancelled";
  number: string | null;
  orderedAt: string;
  readyAt: string | null;
  /** The line set up here from it, or null while it is not. */
  lineId: string | null;
  /** Another computer of this business answers it, so it cannot be set up here. */
  elsewhere: boolean;
};

export type PhoneNumbers = {
  available: boolean;
  /** One more number's monthly price, in cents excl. VAT; null while BlackArk does not sell it. */
  monthlyCents: number | null;
  buyUrl: string | null;
  numbers: PhoneNumberOrder[];
  error: string | null;
};

export function phoneNumbersQueryOptions() {
  return queryOptions({
    queryKey: phoneLineKeys.numbers(),
    queryFn: async (): Promise<PhoneNumbers> =>
      (
        await client("/api/phone-line/numbers", {
          fallback: "Could not load the phone numbers",
        })
      ).json(),
    refetchInterval: 60_000,
  });
}

/** Whether the paid add-on is on for this business, and the line when it is. */
export type PhoneLineState = {
  allowed: boolean;
  line: PhoneLine | null;
  /** Every number, the first first. */
  lines: PhoneLine[];
  /** The administrator's switches (v0.1.72); absent from servers before it. */
  features?: { outgoingCalls: boolean; approvalCalls: boolean };
};

export function phoneLineQueryOptions() {
  return queryOptions({
    queryKey: phoneLineKeys.line(),
    queryFn: async (): Promise<PhoneLineState> =>
      (
        await client("/api/phone-line", {
          fallback: "Could not load the phone line",
        })
      ).json(),
    refetchInterval: 10_000,
  });
}

export function phoneCallsQueryOptions() {
  return queryOptions({
    queryKey: phoneLineKeys.calls(),
    queryFn: (): Promise<PhoneCall[]> =>
      client("/api/phone-line/calls", "calls", {
        fallback: "Could not load the call log",
      }),
    refetchInterval: 15_000,
  });
}
