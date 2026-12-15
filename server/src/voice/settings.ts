/**
 * Live voice, switched on in Settings (v0.1.72). Until now it ran only where the deployment set
 * VOICE_PROVIDER, VOICE_MODEL and VOICE_API_KEY, which the desktop never does, so it was off on every
 * desktop install. An administrator now switches it on, chooses the speech model, and gives it a key:
 * one of their own model connections to the speech provider (Settings, Models), or a key entered
 * here, sealed like every other secret (rekey.ts).
 *
 * The deployment's VOICE_* variables, when set, still win: a hosted deployment keeps what it has.
 *
 * NEVER TO A BROWSER. `view` says whether a key is stored and where it comes from, never the key.
 */
import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../credentials";
import type { Database } from "../db/client";
import { voiceSettings } from "../db/schema";
import type { ModelConnectionStore } from "../models/connections";
import type { VoiceConfig } from "./config";
import { createVoiceProvider, type VoiceProvider } from "./provider";

/** The speech models offered, the small one first and the default (Amgad, 15 Dec 2026). */
export const VOICE_MODELS = [
  "gpt-realtime-2.1-mini",
  "gpt-realtime-2.1",
  "gpt-realtime",
] as const;
export type VoiceModel = (typeof VOICE_MODELS)[number];
export const DEFAULT_VOICE_MODEL: VoiceModel = "gpt-realtime-2.1-mini";

/** The model connections whose key the speech service takes. */
const SPEECH_PROVIDER_ID = "openai";
const ROW_ID = "deployment";

export type VoiceSettingsView = {
  enabled: boolean;
  model: string;
  models: string[];
  /** Where the key comes from: a model connection, a key entered here, or none yet. */
  keySource: "connection" | "own" | null;
  connectionId: string | null;
  /** The connection's own name, when it is this administrator's. */
  connectionLabel: string | null;
  hasOwnKey: boolean;
  /** The deployment's own VOICE_* settings are in use; this page's choice waits behind them. */
  managedByDeployment: boolean;
  /** Whether a call can start now. */
  ready: boolean;
};

export type VoiceSettingsPatch = {
  enabled?: boolean;
  model?: string;
  /** One of the administrator's connections; null forgets it. Replaces a key entered here. */
  connectionId?: string | null;
  /** A key to keep sealed; null or empty removes it. Replaces a chosen connection. */
  apiKey?: string | null;
};

/** A change that cannot be made, in words the administrator is shown. */
export class VoiceSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoiceSettingsError";
  }
}

export type VoiceSettingsService = ReturnType<typeof createVoiceSettings>;

type Row = typeof voiceSettings.$inferSelect;

export function createVoiceSettings(
  database: Database,
  options: {
    encryptionKey: string;
    connections: Pick<ModelConnectionStore, "get" | "open">;
    /** The deployment's VOICE_* settings (config.ts), which win when present. */
    environment?: VoiceConfig;
    now?: () => Date;
  },
) {
  const now = options.now ?? (() => new Date());
  /** One provider per key and model, so a call does not build a new one each time. */
  let cached: { signature: string; provider: VoiceProvider } | null = null;

  async function load(): Promise<Row | undefined> {
    const [row] = await database
      .select()
      .from(voiceSettings)
      .where(eq(voiceSettings.id, ROW_ID))
      .limit(1);
    return row;
  }

  async function keyOf(row: Row): Promise<string | null> {
    if (row.sealedKey) {
      try {
        return await decryptSecret(options.encryptionKey, row.sealedKey);
      } catch {
        console.error(JSON.stringify({ type: "voice-key-unreadable" }));
        return null;
      }
    }
    if (row.connectionUserId && row.connectionId) {
      const connection = await options.connections
        .open(row.connectionUserId, row.connectionId)
        .catch(() => null);
      if (connection?.providerId !== SPEECH_PROVIDER_ID) return null;
      return connection.apiKey?.trim() || null;
    }
    return null;
  }

  async function config(): Promise<VoiceConfig | undefined> {
    if (options.environment) return options.environment;
    const row = await load();
    if (!row?.enabled) return undefined;
    const apiKey = await keyOf(row);
    if (!apiKey) return undefined;
    return {
      provider: "openai-realtime",
      model: row.model,
      apiKey,
      voice: "marin",
    };
  }

  async function view(actorId: string): Promise<VoiceSettingsView> {
    const row = await load();
    const connection =
      row?.connectionId && row.connectionUserId === actorId
        ? await options.connections.get(actorId, row.connectionId)
        : null;
    return {
      enabled: row?.enabled ?? false,
      model: row?.model ?? DEFAULT_VOICE_MODEL,
      models: [...VOICE_MODELS],
      keySource: row?.sealedKey
        ? "own"
        : row?.connectionId
          ? "connection"
          : null,
      connectionId: row?.connectionId ?? null,
      connectionLabel: connection?.label ?? null,
      hasOwnKey: Boolean(row?.sealedKey),
      managedByDeployment: options.environment !== undefined,
      ready: (await config()) !== undefined,
    };
  }

  async function update(
    actorId: string,
    patch: VoiceSettingsPatch,
  ): Promise<VoiceSettingsView> {
    const row = await load();
    const next = {
      enabled: row?.enabled ?? false,
      model: row?.model ?? DEFAULT_VOICE_MODEL,
      connectionUserId: row?.connectionUserId ?? null,
      connectionId: row?.connectionId ?? null,
      sealedKey: row?.sealedKey ?? null,
    };
    if (patch.model !== undefined) {
      if (!(VOICE_MODELS as readonly string[]).includes(patch.model))
        throw new VoiceSettingsError("Choose one of the speech models listed.");
      next.model = patch.model;
    }
    if (patch.connectionId !== undefined) {
      if (patch.connectionId === null) {
        next.connectionUserId = null;
        next.connectionId = null;
      } else {
        const connection = await options.connections.get(
          actorId,
          patch.connectionId,
        );
        if (connection?.providerId !== SPEECH_PROVIDER_ID || !connection.hasKey)
          throw new VoiceSettingsError(
            "That model connection cannot be used for live voice. Choose one of yours that has a key.",
          );
        next.connectionUserId = actorId;
        next.connectionId = connection.id;
        next.sealedKey = null;
      }
    }
    if (patch.apiKey !== undefined) {
      const key = patch.apiKey?.trim() ?? "";
      if (key) {
        next.sealedKey = await encryptSecret(options.encryptionKey, key);
        next.connectionUserId = null;
        next.connectionId = null;
      } else {
        next.sealedKey = null;
      }
    }
    if (patch.enabled !== undefined) next.enabled = patch.enabled;
    if (next.enabled && !next.sealedKey && !next.connectionId)
      throw new VoiceSettingsError(
        "Choose a model connection or enter a key before switching live voice on.",
      );
    const values = { ...next, updatedBy: actorId, updatedAt: now() };
    await database
      .insert(voiceSettings)
      .values({ id: ROW_ID, ...values })
      .onConflictDoUpdate({ target: voiceSettings.id, set: values });
    cached = null;
    return view(actorId);
  }

  async function provider(): Promise<VoiceProvider | undefined> {
    const resolved = await config();
    if (!resolved) return undefined;
    const signature = JSON.stringify(resolved);
    if (cached?.signature !== signature)
      cached = { signature, provider: createVoiceProvider(resolved) };
    return cached.provider;
  }

  return { view, update, config, provider };
}
