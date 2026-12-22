import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import { type PhoneLineHours, phoneLineKeys } from "./queries";

/** What an administrator sends. The token and the key only when they are typed in. */
export type PhoneLineForm = {
  relayUrl: string;
  lineToken?: string;
  speechKey?: string;
  name: string;
  /** The first of `agentIds`, for servers from before groups. */
  agentId: string;
  agentIds: string[];
  speechModel: string;
  voice: string;
  greeting: string;
  /** Empty: the normal greeting is used after hours too (v0.1.74). */
  afterHoursGreeting: string;
  /** Facts the phone agents get on every call (v0.1.74). Empty: none. */
  centreInfo: string;
  hours: PhoneLineHours | null;
  enabled: boolean;
};

/** Saves a number: a new one (`lineId` null, with the token BlackArk gave for it) or a change. */
export function savePhoneLineMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async ({
      lineId,
      form,
    }: {
      lineId: string | null;
      form: PhoneLineForm;
    }) =>
      (
        await client(
          lineId
            ? `/api/phone-line/lines/${encodeURIComponent(lineId)}`
            : "/api/phone-line/lines",
          {
            method: lineId ? "PUT" : "POST",
            body: form,
            fallback: "The phone line could not be saved",
          },
        )
      ).json(),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneLineKeys.all }),
  });
}

/** A number BlackArk set up: made a line here with the employees chosen. Its token stays on the server. */
export function setUpPhoneNumberMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async ({
      orderId,
      form,
    }: {
      orderId: string;
      form: Omit<PhoneLineForm, "lineToken">;
    }) =>
      (
        await client(
          `/api/phone-line/numbers/${encodeURIComponent(orderId)}/set-up`,
          {
            method: "POST",
            body: form,
            fallback: "The phone number could not be set up",
          },
        )
      ).json(),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneLineKeys.all }),
  });
}

export function removePhoneLineMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (lineId: string) => {
      await client(`/api/phone-line/lines/${encodeURIComponent(lineId)}`, {
        method: "DELETE",
        fallback: "The phone line could not be removed",
      });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneLineKeys.all }),
  });
}

export function callbackDoneMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (id: string) => {
      await client(
        `/api/phone-line/calls/${encodeURIComponent(id)}/callback-done`,
        {
          method: "POST",
          fallback: "Could not mark the callback as done",
        },
      );
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneLineKeys.calls() }),
  });
}

/**
 * "Buy phone answering" (Amgad's test, 15 Dec 2026, #55): the payment page BlackArk opened for this
 * install. The server then asks BlackArk every 20 seconds, so the add-on unlocks by itself once it
 * is paid; BlackArk charges and switches it on. When the page could not be made, the error says so.
 */
export function buyPhoneAddonMutationOptions() {
  return mutationOptions({
    mutationFn: async (): Promise<{ buyUrl: string }> =>
      (
        await client("/api/activation/phone-addon", {
          method: "POST",
          fallback: "Could not open the payment page",
        })
      ).json(),
  });
}

/** "Allow outgoing calls" (v0.1.72), for administrators. */
export function setPhoneFeaturesMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (input: { outgoingCalls: boolean }) =>
      (
        await client("/api/phone-line/features", {
          method: "PUT",
          body: input,
          fallback: "Outgoing calls could not be switched.",
        })
      ).json(),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneLineKeys.all }),
  });
}
