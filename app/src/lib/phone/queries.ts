import {
  mutationOptions,
  type QueryClient,
  queryOptions,
} from "@tanstack/react-query";
import { client, tryClient } from "@/lib/client";

/**
 * Approving by phone (P2 idea 10). Offered where the phone line is set up (v0.1.72) or the
 * simulated phone is mounted; elsewhere the settings answer 404.
 */
export type PhoneSettings = {
  /** How calls ring now: through the phone line, inside the app, or not yet (an admin's switch). */
  provider: "phone-line" | "simulated" | "off" | string;
  /** This person is an administrator, whose switch is under Admin, then Phone approval (#56). */
  canSwitch: boolean;
  /** Who can turn it on, by name, for anyone else while it is off. */
  administrators: string[];
  phone: string | null;
  hasPin: boolean;
  agentIds: string[];
};

export type PhoneCall = {
  id: string;
  approvalId: string;
  step: "ringing" | "pin" | "choose" | "ended";
  outcome: string | null;
  said: string;
  startedAt: string;
};

/**
 * The administrator's switch (Admin, then Phone approval; #56): whether approval calls ring through
 * the phone line, and whether they can yet (the phone add-on, with a line set up and switched on).
 */
export type ApprovalSwitch = { on: boolean; ready: boolean };

export const phoneKeys = {
  all: ["phone-approval"] as const,
  settings: ["phone-approval", "settings"] as const,
  calls: ["phone-approval", "calls"] as const,
  switch: ["phone-approval", "switch"] as const,
};

/** The person's settings, or null when this deployment does not offer phone approval. */
export function phoneSettingsQueryOptions() {
  return queryOptions({
    queryKey: phoneKeys.settings,
    queryFn: async (): Promise<PhoneSettings | null> => {
      const response = await tryClient("/api/phone-approval/settings").catch(
        () => null,
      );
      if (response?.status !== 200) return null;
      return (await response.json()) as PhoneSettings;
    },
    retry: false,
  });
}

/** The administrator's switch, for Admin, then Phone approval. */
export function approvalSwitchQueryOptions() {
  return queryOptions({
    queryKey: phoneKeys.switch,
    queryFn: async (): Promise<ApprovalSwitch> =>
      (
        await client("/api/phone-approval/switch", {
          fallback: "Phone approval could not be loaded.",
        })
      ).json(),
  });
}

export function savePhoneSettingsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (input: {
      phone: string;
      pin?: string;
      agentIds: string[];
    }) => {
      await client("/api/phone-approval/settings", {
        method: "PUT",
        body: input,
        fallback: "Phone approval could not be saved.",
      });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: phoneKeys.settings }),
  });
}

/** The administrator's switch: approval calls ring through the business's phone line. */
export function setApprovalCallsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (on: boolean) => {
      await client("/api/phone-approval/switch", {
        method: "PUT",
        body: { on },
        fallback: "Phone approval could not be switched.",
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: phoneKeys.all }),
  });
}

/** Calls ringing or going on for this person: the simulated phone. Asked every two seconds. */
export function phoneCallsQueryOptions(enabled: boolean) {
  return queryOptions({
    queryKey: phoneKeys.calls,
    queryFn: async (): Promise<PhoneCall[]> => {
      const response = await tryClient("/api/phone-approval/calls").catch(
        () => null,
      );
      if (response?.status !== 200) return [];
      return ((await response.json()) as { calls: PhoneCall[] }).calls;
    },
    enabled,
    refetchInterval: enabled ? 2_000 : false,
    retry: false,
  });
}

/** Answer, press keys on, or hang up a simulated call. */
export function phoneCallActionMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (input: {
      callId: string;
      action: "answer" | "keys" | "hang-up";
      keys?: string;
    }): Promise<PhoneCall | null> => {
      const response = await client(
        `/api/phone-approval/calls/${encodeURIComponent(input.callId)}/${input.action}`,
        {
          method: "POST",
          ...(input.keys ? { body: { keys: input.keys } } : {}),
          fallback: "The call could not be answered.",
        },
      );
      if (response.status === 204) return null;
      return ((await response.json()) as { call: PhoneCall }).call;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: phoneKeys.calls });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });
}
