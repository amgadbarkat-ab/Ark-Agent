import { queryOptions } from "@tanstack/react-query";
import { client, tryClient } from "@/lib/client";
import type { TrainingPackage } from "../../../../shared/training";

/** One tier of "Train your agents", as BlackArk sells it: cents a month, excluding VAT. */
export type TrainingTierPrice = {
  key: string;
  upTo: number;
  monthlyCents: number;
};

export type TrainingOrderStatus = "active" | "ending" | "ended";

export type TrainingRequest = {
  id: string;
  /** `prepared`: only on this computer. `ordered`: gone to the payment page. `sent`: BlackArk has it. */
  status: "prepared" | "ordered" | "sent";
  agents: string[];
  goal: string;
  months: number;
  includeChats: boolean;
  bytes: number;
  createdAt: string;
  sentAt: string | null;
  /** BlackArk's order for it, once paid. */
  order: {
    agents: number;
    status: TrainingOrderStatus;
    orderedAt: string;
    paidUntil: string | null;
  } | null;
};

export type TrainingState = {
  available: boolean;
  tiers: TrainingTierPrice[];
  requests: TrainingRequest[];
  error: string | null;
};

export const trainingKeys = {
  all: ["training"] as const,
  state: () => ["training", "state"] as const,
  text: (requestId: string) => ["training", "text", requestId] as const,
};

/** How often BlackArk is asked again while a payment is on its way. */
const PAYING_MS = 15_000;

/**
 * Whether BlackArk offers it here, its prices, and this administrator's requests. Null for anyone who
 * may not order: being refused is an answer, and the screen then shows nothing.
 */
export function trainingQueryOptions() {
  return queryOptions({
    queryKey: trainingKeys.state(),
    queryFn: async (): Promise<TrainingState | null> => {
      const response = await tryClient("/api/training?fresh=1");
      if (!response.ok) return null;
      return ((await response.json()) as { training: TrainingState }).training;
    },
    refetchInterval: (query) =>
      query.state.data?.requests.some((one) => one.status === "ordered")
        ? PAYING_MS
        : false,
  });
}

/** Where the whole text of a request is, to save as a file. */
export const trainingTextPath = (requestId: string) =>
  `/api/training/requests/${encodeURIComponent(requestId)}/text`;

/** The package of a request, exactly as it would be sent. */
export function trainingTextQueryOptions(requestId: string) {
  return queryOptions({
    queryKey: trainingKeys.text(requestId),
    queryFn: async (): Promise<TrainingPackage> =>
      (
        await client(trainingTextPath(requestId), {
          fallback: "What would be sent could not be shown",
        })
      ).json(),
    // It is made once and never changes.
    staleTime: Number.POSITIVE_INFINITY,
  });
}
