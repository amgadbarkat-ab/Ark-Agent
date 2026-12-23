import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AgentProfileStore } from "../agents/profile-store";
import { type AppVariables, requireAdmin } from "../auth/guards";
import type { ChannelStore } from "../channels/routes";
import { callStarted } from "./live-calls";
import {
  isVoiceLanguage,
  isVoiceSdp,
  MAX_VOICE_SDP_BYTES,
  type VoiceConnection,
  type VoiceProvider,
} from "./provider";
import {
  createVoiceSessionRoutes,
  type VoiceSessionServices,
} from "./session-routes";
import {
  VoiceSettingsError,
  type VoiceSettingsPatch,
  type VoiceSettingsService,
} from "./settings";

const VOICE_HANDSHAKE_TIMEOUT_MS = 20_000;
const ATTEMPT_WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;
const MAX_TRACKED_USERS = 1024;

/**
 * The provider, or how to find it now: since v0.1.72 an administrator switches live voice on in
 * Settings, so the routes ask on every request rather than once at start.
 */
export type VoiceProviderSource =
  | VoiceProvider
  | undefined
  | (() => Promise<VoiceProvider | undefined>);

export function createVoiceRoutes(
  requireUser: MiddlewareHandler<{ Variables: AppVariables }>,
  source: VoiceProviderSource,
  channels: Pick<ChannelStore, "get"> | undefined,
  profiles?: Pick<AgentProfileStore, "get">,
  sessions?: VoiceSessionServices,
  settings?: VoiceSettingsService,
) {
  const app = new Hono<{ Variables: AppVariables }>();
  const active = new Set<string>();
  const attempts = new Map<string, { count: number; expires: number }>();
  const current = async (): Promise<VoiceProvider | undefined> => {
    if (typeof source !== "function") return source;
    try {
      return await source();
    } catch {
      return undefined;
    }
  };
  app.use("*", requireUser);
  app.route("/sessions", createVoiceSessionRoutes(sessions));
  if (settings) app.route("/settings", createVoiceSettingsRoutes(settings));
  app.get("/config", async (context) => {
    context.header("Cache-Control", "no-store");
    const provider = await current();
    if (!provider || !channels || !profiles)
      return context.json({ error: "Live voice is not configured." }, 503);
    return context.json({ transport: provider.transport });
  });
  app.post(
    "/calls",
    async (context, next) => {
      context.header("Cache-Control", "no-store");
      // Cross-origin HTML forms cannot set this header; this route grants no CORS access.
      if (context.req.header("x-openbot-voice") !== "1") {
        return context.json({ error: "Invalid voice request." }, 403);
      }
      if (!(await current()) || !channels || !profiles)
        return context.json({ error: "Live voice is not configured." }, 503);
      const userId = context.var.actor.id;
      const now = Date.now();
      for (const [id, attempt] of attempts) {
        if (attempt.expires <= now) attempts.delete(id);
      }
      const attempt = attempts.get(userId);
      if (
        active.has(userId) ||
        active.size >= 8 ||
        (attempt && attempt.count >= MAX_ATTEMPTS) ||
        (!attempt && attempts.size >= MAX_TRACKED_USERS)
      ) {
        context.header("Retry-After", "60");
        return context.json(
          {
            error: "Too many voice connection attempts. Please retry shortly.",
          },
          429,
        );
      }
      attempts.set(userId, {
        count: (attempt?.count ?? 0) + 1,
        expires: attempt?.expires ?? now + ATTEMPT_WINDOW_MS,
      });
      active.add(userId);
      try {
        await next();
      } finally {
        active.delete(userId);
      }
    },
    bodyLimit({
      maxSize: MAX_VOICE_SDP_BYTES,
      onError: (context) =>
        context.json({ error: "Voice connection request is too large." }, 413),
    }),
    async (context) => {
      if (
        context.req.header("content-type")?.split(";")[0]?.trim() !==
        "application/json"
      ) {
        return context.json(
          { error: "A JSON voice connection request is required." },
          400,
        );
      }
      const body: unknown = await context.req.json().catch(() => null);
      if (
        !body ||
        typeof body !== "object" ||
        !("channelId" in body) ||
        typeof body.channelId !== "string" ||
        !body.channelId.trim() ||
        body.channelId.length > 256
      ) {
        return context.json(
          { error: "A channel and valid audio SDP are required." },
          400,
        );
      }
      const provider = await current();
      if (!provider || !channels || !profiles)
        return context.json({ error: "Live voice is not configured." }, 503);
      const offer = "sdp" in body ? body.sdp : undefined;
      const language =
        "language" in body && isVoiceLanguage(body.language)
          ? body.language
          : undefined;
      if (
        (provider.transport === "webrtc" || offer !== undefined) &&
        !isVoiceSdp(offer)
      ) {
        return context.json(
          { error: "A valid audio SDP offer is required." },
          400,
        );
      }
      let channel: Awaited<ReturnType<ChannelStore["get"]>>;
      try {
        channel = await channels.get(context.var.actor, body.channelId);
      } catch {
        return context.json(
          { error: "The channel could not be loaded. Please retry." },
          503,
        );
      }
      if (!channel) return context.json({ error: "Channel not found." }, 404);
      if (!channel.active)
        return context.json(
          { error: "This channel is no longer active." },
          409,
        );
      const agentId = channel.agentIds[0];
      if (channel.agentIds.length !== 1 || !agentId)
        return context.json(
          { error: "Live voice requires a channel with exactly one agent." },
          400,
        );
      let profile: Awaited<ReturnType<AgentProfileStore["get"]>>;
      try {
        profile = await profiles.get(context.var.actor, agentId);
      } catch {
        return context.json(
          { error: "The agent could not be loaded. Please retry." },
          503,
        );
      }
      if (!profile || profile.deletedAt)
        return context.json({ error: "Agent not found." }, 404);
      const timeout = new AbortController();
      const timer = setTimeout(
        () => timeout.abort(),
        VOICE_HANDSHAKE_TIMEOUT_MS,
      );
      const signal = AbortSignal.any([context.req.raw.signal, timeout.signal]);
      try {
        signal.throwIfAborted();
        const connection = await connectWithCancellation(provider, {
          sdp: typeof offer === "string" ? offer : undefined,
          agentName: profile.name,
          agentTitle: profile.title,
          agentRole: profile.roleDescription,
          userId: context.var.actor.id,
          ...(language ? { language } : {}),
          signal,
        });
        callStarted(channel.id);
        return context.json(connection);
      } catch {
        return signal.aborted
          ? context.json(
              {
                error:
                  "Voice connection timed out or was cancelled. Please retry.",
              },
              504,
            )
          : context.json(
              {
                error:
                  "The voice service could not start a call. Please retry.",
              },
              502,
            );
      } finally {
        clearTimeout(timer);
      }
    },
  );
  return app;
}

/**
 * Live voice in Settings (v0.1.72), for administrators: whether it is on, the speech model, and
 * whose key it uses. What comes back never holds a key, only whether one is stored.
 */
function createVoiceSettingsRoutes(settings: VoiceSettingsService) {
  const app = new Hono<{ Variables: AppVariables }>();
  app.use("*", async (context, next) => {
    context.header("Cache-Control", "no-store");
    const denied = requireAdmin(context);
    if (denied) return denied;
    await next();
  });
  app.get("/", async (context) =>
    context.json(await settings.view(context.var.actor.id)),
  );
  app.put("/", async (context) => {
    const body: unknown = await context.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body))
      return context.json(
        { error: "A voice settings change is required." },
        400,
      );
    const input = body as Record<string, unknown>;
    const patch: VoiceSettingsPatch = {};
    if ("enabled" in input) {
      if (typeof input.enabled !== "boolean")
        return context.json({ error: "Say whether live voice is on." }, 400);
      patch.enabled = input.enabled;
    }
    if ("model" in input) {
      if (typeof input.model !== "string")
        return context.json({ error: "Choose a speech model." }, 400);
      patch.model = input.model;
    }
    if ("connectionId" in input) {
      if (input.connectionId !== null && typeof input.connectionId !== "string")
        return context.json({ error: "Choose a model connection." }, 400);
      patch.connectionId = input.connectionId;
    }
    if ("apiKey" in input) {
      if (
        input.apiKey !== null &&
        (typeof input.apiKey !== "string" || input.apiKey.length > 512)
      )
        return context.json({ error: "Enter a valid key." }, 400);
      patch.apiKey = input.apiKey;
    }
    try {
      return context.json(await settings.update(context.var.actor.id, patch));
    } catch (error) {
      if (error instanceof VoiceSettingsError)
        return context.json({ error: error.message }, 400);
      throw error;
    }
  });
  return app;
}

/** A misbehaving adapter must not retain the user's handshake slot after cancellation. */
async function connectWithCancellation(
  provider: VoiceProvider,
  input: Parameters<VoiceProvider["connect"]>[0],
): Promise<VoiceConnection> {
  const { signal } = input;
  let abort: () => void = () => {};
  try {
    return await Promise.race([
      provider.connect(input),
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
