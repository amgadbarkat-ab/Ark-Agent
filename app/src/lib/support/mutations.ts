import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import {
  type SupportChat,
  type SupportPayload,
  type SupportRequest,
  supportKeys,
} from "./queries";

export type SupportInput = {
  subject: string;
  message: string;
  urgent: boolean;
  includeDiagnostics: boolean;
  language: "el" | "en";
  /** Before activation only: where BlackArk may answer, if the person gives it. */
  contactEmail?: string;
  /** The preview the person read, so that exactly it is sent. */
  previewId?: string;
};

const FALLBACK = "Could not reach Help & support";

/** Exactly what would be sent, for the person to read before sending. Changes nothing. */
export function previewSupportRequest(
  input: SupportInput,
): Promise<SupportPayload> {
  return client("/api/support/preview", "payload", {
    method: "POST",
    body: input,
    fallback: FALLBACK,
  });
}

/** Sends the request; when BlackArk cannot be reached it is kept and sent again later. */
export function sendSupportRequestMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: (input: SupportInput): Promise<SupportRequest> =>
      client("/api/support/requests", "request", {
        method: "POST",
        body: input,
        fallback: FALLBACK,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: supportKeys.all }),
  });
}

/** One message in the live chat. The same `id` again, after a lost answer, is the same message. */
export type SupportChatInput = {
  id: string;
  text: string;
  language: "el" | "en";
};

export function sendSupportChatMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: (input: SupportChatInput): Promise<SupportChat> =>
      client("/api/support/chat", "chat", {
        method: "POST",
        body: input,
        fallback: FALLBACK,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: supportKeys.chat }),
  });
}

/** The person was shown BlackArk's answers up to `at`, in one case or in the chat. */
export type SupportSeen = { case: number | "chat"; at: string };

/** Unnoticed when it fails: the answer stays marked as new, and is marked as read the next time. */
export function markSupportSeenMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (input: SupportSeen): Promise<void> => {
      await client("/api/support/seen", {
        method: "POST",
        body: input,
        fallback: FALLBACK,
      });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: supportKeys.news }),
  });
}
