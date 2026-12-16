import { IconMicrophone } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { PageRows, PageSection } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import { modelConnectionsQueryOptions } from "@/lib/models/queries";
import { updateVoiceSettingsMutationOptions } from "@/lib/voice/mutations";
import {
  type VoiceSettings,
  voiceSettingsQueryOptions,
} from "@/lib/voice/queries";
import { queryClient } from "@/query-client";

/** The model connections whose key the speech service takes. */
const SPEECH_PROVIDER_ID = "openai";
const OWN_KEY = "own";

/**
 * Live voice (v0.1.72): an administrator switches it on, chooses the speech model, and gives it a
 * key, from one of their own model connections or typed in here. The server keeps the key sealed and
 * never sends it back. Calls speak the person's language, Greek or English.
 */
export function VoiceSettingsSection() {
  const t = useT();
  const id = useId();
  const settings = useQuery(voiceSettingsQueryOptions());
  const connections = useQuery(modelConnectionsQueryOptions());
  const save = useMutation(updateVoiceSettingsMutationOptions(queryClient));
  const [typingKey, setTypingKey] = useState(false);
  const [key, setKey] = useState("");
  if (settings.isPending || settings.isError) return null;
  const data = settings.data;
  const usable = (connections.data ?? []).filter(
    (connection) =>
      connection.providerId === SPEECH_PROVIDER_ID && connection.hasKey,
  );
  const source =
    typingKey || data.keySource === "own" ? OWN_KEY : (data.connectionId ?? "");
  return (
    <PageSection
      description={t(
        "Talk with a digital employee by voice, in Greek or English. The key's owner is billed for speech by the speech service directly.",
      )}
      title={t("Live voice")}
    >
      <PageRows>
        <Item size="sm">
          <ItemMedia variant="icon">
            <IconMicrophone />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{t("Live voice")}</ItemTitle>
            <ItemDescription>{statusOf(data, t)}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Switch
              aria-label={t("Live voice")}
              checked={data.enabled}
              disabled={save.isPending}
              onCheckedChange={(enabled) => save.mutate({ enabled })}
            />
          </ItemActions>
        </Item>
      </PageRows>
      <div className="mt-4 grid grid-cols-1 gap-3 @min-[36rem]:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-model`}>{t("Speech model")}</Label>
          <select
            className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            disabled={save.isPending}
            id={`${id}-model`}
            onChange={(event) => save.mutate({ model: event.target.value })}
            value={data.model}
          >
            {data.models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-key`}>{t("Key")}</Label>
          <select
            className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            disabled={save.isPending}
            id={`${id}-key`}
            onChange={(event) => {
              const value = event.target.value;
              if (value === OWN_KEY) {
                setTypingKey(true);
              } else if (value) {
                setTypingKey(false);
                save.mutate({ connectionId: value });
              }
            }}
            value={source}
          >
            <option value="">{t("Choose…")}</option>
            {usable.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.label}
              </option>
            ))}
            {data.connectionId &&
            !usable.some((connection) => connection.id === data.connectionId) &&
            data.keySource === "connection" ? (
              <option value={data.connectionId}>
                {data.connectionLabel ?? t("Another administrator's model")}
              </option>
            ) : null}
            <option value={OWN_KEY}>{t("Enter a key")}</option>
          </select>
        </div>
      </div>
      {source === OWN_KEY ? (
        <form
          className="mt-3 flex flex-col gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!key.trim()) return;
            save.mutate(
              { apiKey: key },
              {
                onSuccess: () => {
                  setKey("");
                  setTypingKey(false);
                },
              },
            );
          }}
        >
          <Label htmlFor={`${id}-secret`}>{t("Speech service key")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              autoComplete="off"
              className="max-w-sm"
              id={`${id}-secret`}
              onChange={(event) => setKey(event.target.value)}
              type="password"
              value={key}
            />
            <Button
              disabled={save.isPending || !key.trim()}
              size="sm"
              type="submit"
            >
              {t("Save key")}
            </Button>
          </div>
          {data.hasOwnKey ? (
            <p className="text-muted-foreground text-xs">
              {t("A key is stored.")}
            </p>
          ) : null}
        </form>
      ) : null}
      {save.error ? (
        <p className="mt-3 text-destructive text-sm" role="alert">
          {t(save.error.message)}
        </p>
      ) : null}
    </PageSection>
  );
}

function statusOf(data: VoiceSettings, t: (text: string) => string): string {
  if (data.managedByDeployment)
    return t("Set by this deployment's own configuration.");
  if (!data.enabled) return t("Off.");
  return data.ready
    ? t("On. Digital employees can take calls.")
    : t(
        "On, but the key cannot be used. Choose a model connection or enter a key.",
      );
}
