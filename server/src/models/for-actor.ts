import {
  decodeModelOverride,
  encodeModelOverride,
} from "../../../shared/model-header";
import { providerById } from "../../../shared/model-providers";
import type { ChosenModel, ModelForActor } from "../copilot";
import type { ModelConnectionStore } from "./connections";
import { mintModelGrant, readModelGrant } from "./grant";
import type { ConnectionLanguageModel } from "./language-model";
import { languageModelFor } from "./language-model";
import { STARTER_CONNECTION_ID, type StarterModel } from "./starter";

type GuardedFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * A connection the person chose and that cannot be used, with the sentence they are told.
 *
 * Kept in the place of the model it should have been, so it stops the digital employees that use it and
 * no other, and nobody can mistake it for "none was chosen".
 */
export class UnusableConnectionError extends Error {
  constructor(sentence: string) {
    super(sentence);
    this.name = "UnusableConnectionError";
  }
}

const unavailableProvider = (label: string) =>
  new UnusableConnectionError(
    `Your model connection "${label}" uses a provider that is no longer available. Choose another in Settings, then Models.`,
  );

/**
 * Turns a person's connections into the models their runs use: their default, and the one they
 * chose for any Bot they pointed elsewhere.
 *
 * Nobody having chosen one is not a problem. The deployment's free starter model answers when it has
 * one; otherwise the deployment's own model does, as it always has.
 * Having chosen one that cannot be used IS a problem, and is reported as one rather than worked
 * around, because the only thing to fall back to is a model somebody else is paying for. It is the
 * problem of the Bots that use that one: `modelForBot` raises it for them.
 */
export function createModelForActor(
  store: ModelConnectionStore,
  fetchImpl: GuardedFetch,
  starter?: StarterModel,
  /** The fetch for one person's calls (v0.1.57): a sub-profile's are public and https only. */
  fetchFor?: (actorId: string) => Promise<GuardedFetch>,
): ModelForActor {
  const build = async (
    actorId: string,
    connectionId?: string,
  ): Promise<ChosenModel | undefined> => {
    let opened: Awaited<ReturnType<ModelConnectionStore["open"]>>;
    try {
      opened = await store.open(actorId, connectionId);
    } catch {
      // Never the thrown value: it can carry ciphertext or connection details.
      return new UnusableConnectionError(
        "Your model connection could not be opened. Open Settings, then Models, and enter its key again.",
      );
    }
    if (!opened) return undefined;
    const provider = providerById(opened.providerId);
    if (!provider || provider.unavailable) {
      return unavailableProvider(opened.label);
    }
    return languageModelFor(
      {
        providerId: provider.id,
        protocol: provider.protocol,
        baseUrl: opened.baseUrl,
        apiKey: opened.apiKey,
        model: opened.model,
      },
      fetchFor ? await fetchFor(actorId) : fetchImpl,
    );
  };

  return async (actorId) => {
    const choices = await store.choices(actorId);
    const connection = await build(actorId);
    // One model per distinct connection, however many Bots share it.
    const byConnection = new Map<string, ChosenModel>();
    const forBot = new Map<string, ChosenModel>();
    for (const [botId, connectionId] of Object.entries(choices)) {
      let model = byConnection.get(connectionId);
      if (!model) {
        model = await build(actorId, connectionId);
        if (model) byConnection.set(connectionId, model);
      }
      if (model) forBot.set(botId, model);
    }
    // Somebody who has added nothing gets the starter model, when the deployment has one. Somebody who
    // HAS added a connection never does: if theirs cannot be opened that is an error with a sentence
    // (see `build`), and quietly answering with a different model would hide it.
    const fallback =
      !connection && starter
        ? languageModelFor(
            {
              providerId: "ark-starter",
              protocol: "openai",
              baseUrl: starter.config.baseUrl,
              apiKey: null,
              model: starter.config.model,
            },
            // The starter's own fetch: it waits for a turn and adds the operator's token.
            starter.fetch,
          )
        : undefined;
    const chosen = connection ?? fallback;
    if (!chosen && forBot.size === 0) return undefined;
    return { ...(chosen ? { connection: chosen } : {}), forBot };
  };
}

/**
 * The model one Bot's words go to, for work done beside its runs (a title, a weekly summary): the one
 * the person chose for that Bot, else their default. Undefined when they chose neither.
 *
 * Throws when the one that Bot needs cannot be used, with the sentence for the person: whoever asks must
 * not read it as "chose none" and go to the deployment's.
 */
export function modelForBot(
  chosen: Awaited<ReturnType<ModelForActor>>,
  botId: string | undefined,
): ConnectionLanguageModel | undefined {
  const model =
    (botId ? chosen?.forBot?.get(botId) : undefined) ?? chosen?.connection;
  if (model instanceof UnusableConnectionError) throw model;
  return model;
}

/** Where the gateway answers, by dialect, as a path on this deployment. */
const GATEWAY_PATH = {
  openai: "/api/model-gateway/openai/v1",
  anthropic: "/api/model-gateway/anthropic",
} as const;

/**
 * What the deployment's own bot is told about a person's model, as a header value.
 *
 * Never the key: a grant that stands in for it, and a path on this deployment's gateway. The bot
 * calls the gateway, the gateway adds the key, and a bot that leaks everything it was told has
 * leaked something that names one connection and expires within minutes.
 *
 * Nobody having chosen is undefined, and the bot uses the deployment's own model. A choice that
 * cannot be honoured is an error with a sentence, for the reason `createModelForActor` gives.
 */
export function createModelHeaderForActor(
  store: ModelConnectionStore,
  encryptionKey: string,
  starter?: StarterModel,
): (actorId: string, botId?: string) => Promise<string | undefined> {
  return async (actorId, botId) => {
    // The connection this person chose for this Bot, else their default.
    const chosen = botId ? await store.choiceFor(actorId, botId) : undefined;
    const connection = chosen
      ? await store.get(actorId, chosen)
      : await store.getDefault(actorId);
    if (!connection) {
      // Nothing of their own: the starter model, through the gateway like any other, so the bot holds a
      // grant that names it and never the operator's token.
      if (!starter) return undefined;
      return encodeModelOverride({
        protocol: "openai",
        baseUrl: GATEWAY_PATH.openai,
        apiKey: mintModelGrant(
          { actorId, connectionId: STARTER_CONNECTION_ID },
          encryptionKey,
        ),
        model: starter.config.model,
        via: "gateway",
      });
    }
    const provider = providerById(connection.providerId);
    const protocol =
      provider?.protocol === "anthropic"
        ? "anthropic"
        : provider?.protocol === "openai"
          ? "openai"
          : undefined;
    if (!provider || provider.unavailable || !protocol) {
      throw unavailableProvider(connection.label);
    }
    return encodeModelOverride({
      protocol,
      baseUrl: GATEWAY_PATH[protocol],
      apiKey: mintModelGrant(
        { actorId, connectionId: connection.id },
        encryptionKey,
      ),
      model: connection.model,
      via: "gateway",
      // OpenAI's own: the bot drives its newer models through the newer API, as the built-in
      // employees do (language-model.ts), which the gateway forwards.
      ...(provider.id === "openai" ? { endpoint: "openai" as const } : {}),
    });
  };
}

/**
 * The same header with a grant that names the run it is sent with, for the gateway to refuse once that
 * run was stopped.
 *
 * Written as the run begins, which is the first moment it has an id. A header that carries no grant of
 * this deployment's is answered as it is.
 */
export function modelHeaderForRun(
  header: string,
  runId: string,
  encryptionKey: string,
): string {
  const override = decodeModelOverride(header);
  const grant = readModelGrant(override?.apiKey, encryptionKey);
  if (!override || !grant) return header;
  return encodeModelOverride({
    ...override,
    apiKey: mintModelGrant({ ...grant, runId }, encryptionKey),
  });
}
