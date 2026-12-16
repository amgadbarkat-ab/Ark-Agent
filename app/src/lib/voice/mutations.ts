import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import { type VoiceSettings, voiceSettingsKeys } from "./queries";

/** One change at a time: on or off, the model, a connection's key, or a key typed in. */
export type VoiceSettingsChange = {
  enabled?: boolean;
  model?: string;
  connectionId?: string | null;
  /** Kept sealed by the server and never shown again; null removes it. */
  apiKey?: string | null;
};

export function updateVoiceSettingsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (change: VoiceSettingsChange): Promise<VoiceSettings> =>
      (
        await client("/api/voice/settings", {
          method: "PUT",
          body: change,
          fallback: "Could not save the live voice settings",
        })
      ).json(),
    onSuccess: (settings) => {
      queryClient.setQueryData(voiceSettingsKeys.all, settings);
    },
  });
}
