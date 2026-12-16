import { queryOptions } from "@tanstack/react-query";
import { client } from "@/lib/client";

/**
 * Live voice as an administrator set it in Settings (v0.1.72). There is no key in it, ever: where the
 * key comes from and whether one is stored is the whole of what the browser may know.
 */
export type VoiceSettings = {
  enabled: boolean;
  model: string;
  models: string[];
  keySource: "connection" | "own" | null;
  connectionId: string | null;
  connectionLabel: string | null;
  hasOwnKey: boolean;
  /** The deployment's own configuration is in use; this page's choice waits behind it. */
  managedByDeployment: boolean;
  ready: boolean;
};

export const voiceSettingsKeys = {
  all: ["voice-settings"] as const,
};

/** For an administrator: GET /api/voice/settings. */
export function voiceSettingsQueryOptions() {
  return queryOptions({
    queryKey: voiceSettingsKeys.all,
    queryFn: async (): Promise<VoiceSettings> =>
      (
        await client("/api/voice/settings", {
          fallback: "Could not load the live voice settings",
        })
      ).json(),
  });
}
