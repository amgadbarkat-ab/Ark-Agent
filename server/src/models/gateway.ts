import { Hono } from "hono";
import { providerById } from "../../../shared/model-providers";
import type { StoppedRuns } from "../agents/stopped-runs";
import type { ModelConnectionStore } from "./connections";
import { readModelGrant } from "./grant";
import { sendWithImageFallback } from "./image-fallback";
import { sendWithModelLimits } from "./rate-limit";
import {
  STARTER_CONNECTION_ID,
  StarterBusyError,
  type StarterModel,
} from "./starter";

type GuardedFetch = (url: string, init?: RequestInit) => Promise<Response>;
type Dialect = "openai" | "anthropic";

/**
 * The only paths a bot may reach on a provider, by dialect.
 *
 * A list, not a pattern: the gateway forwards to an address a person chose, so it offers exactly the
 * calls a model run needs and nothing that could list, read or delete anything else the key can do.
 */
const ALLOWED: Record<
  Dialect,
  ReadonlyArray<{ method: string; path: string }>
> = {
  openai: [
    { method: "POST", path: "chat/completions" },
    { method: "POST", path: "responses" },
    { method: "GET", path: "models" },
  ],
  anthropic: [
    { method: "POST", path: "messages" },
    { method: "POST", path: "messages/count_tokens" },
    { method: "GET", path: "models" },
  ],
};

/** Large enough for a conversation with images in it; not for anything else. */
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

/** The request headers a model call needs. Everything else, including cookies, is left behind. */
const FORWARD_REQUEST = ["content-type", "accept", "anthropic-beta"];
/** The answer headers worth passing back. No cookies, no encodings the runtime has already undone. */
const FORWARD_RESPONSE = [
  "content-type",
  "retry-after",
  "x-request-id",
  "request-id",
  "cache-control",
];

const ANTHROPIC_VERSION = "2023-06-01";

function problem(status: number, message: string) {
  return Response.json(
    { error: { message, type: "ark_gateway_error" } },
    { status },
  );
}

/** The grant, wherever the bot's SDK put it: a bearer token or Anthropic's own header. */
function grantFrom(request: Request): string | undefined {
  const bearer = request.headers.get("authorization");
  if (bearer?.toLowerCase().startsWith("bearer "))
    return bearer.slice(7).trim();
  return request.headers.get("x-api-key")?.trim() || undefined;
}

/**
 * Where the bots' model calls land.
 *
 * Not behind a person's session: the caller is a bot, and what it presents is a grant the server
 * minted for one person's connection. Everything about the connection is looked up here, on every
 * call, so the bot never holds an address or a key and removing a connection takes effect at once.
 */
export function modelGatewayRoutes(options: {
  store: ModelConnectionStore;
  encryptionKey: string;
  /** The guarded fetch: re-checks the address, and every redirect, at the moment of use. */
  fetchImpl: GuardedFetch;
  /** The deployment's free starter model, when it has one. Answers grants that name it. */
  starter?: StarterModel;
  /**
   * The fetch for one person's calls (v0.1.57): a sub-profile's go public and https only, checked on
   * every call (models/public-fetch.ts). Absent uses `fetchImpl` for everyone.
   */
  fetchFor?: (actorId: string) => Promise<GuardedFetch>;
  /**
   * Runs that were stopped, which are answered by no model either: an employee that does not notice
   * Stop would go on spending on the person's account. Absent: no run is known to have been stopped.
   */
  stoppedRuns?: Pick<StoppedRuns, "isStopped">;
}) {
  const { store, encryptionKey, fetchImpl, starter } = options;
  const app = new Hono();

  async function forward(request: Request, dialect: Dialect, rest: string) {
    const route = ALLOWED[dialect].find(
      (entry) => entry.path === rest && entry.method === request.method,
    );
    if (!route) return problem(404, "That is not a model endpoint.");

    const grant = readModelGrant(grantFrom(request), encryptionKey);
    if (!grant) {
      return problem(
        401,
        "This model session has ended. Send your message again to start a new one.",
      );
    }

    if (grant.runId && options.stoppedRuns) {
      let stopped: boolean;
      try {
        stopped = await options.stoppedRuns.isStopped(grant.runId);
      } catch {
        return problem(
          503,
          "The model could not be asked just now. Try again.",
        );
      }
      // Gone, which no client tries again and none reads as a key that was refused.
      if (stopped) return problem(410, "This run was already stopped.");
    }

    /*
     * Where the call goes and how it is sent. A person's own connection goes to the address they
     * chose, with the key they entered, through the guarded fetch. The starter model goes to the
     * address the deployment's operator chose, with the operator's token, through the starter's own
     * queue (which adds the token itself, so there is none here to forget).
     */
    let baseUrl: string;
    let apiKey: string | null;
    let providerName: string;
    let send: GuardedFetch;
    if (grant.connectionId === STARTER_CONNECTION_ID) {
      if (!starter) {
        return problem(
          401,
          "The starter model is not available. Add your own model in Settings, then Models.",
        );
      }
      if (dialect !== "openai") {
        return problem(
          400,
          "That model connection does not speak this protocol.",
        );
      }
      baseUrl = starter.config.baseUrl;
      apiKey = null;
      providerName = "the starter model";
      send = starter.fetch;
    } else {
      let opened: Awaited<ReturnType<ModelConnectionStore["open"]>>;
      try {
        opened = await store.open(grant.actorId, grant.connectionId);
      } catch {
        return problem(
          502,
          "Your model connection could not be opened. Open Settings, then Models, and enter its key again.",
        );
      }
      if (!opened) {
        return problem(
          401,
          "That model connection no longer exists. Choose another in Settings, then Models.",
        );
      }
      const provider = providerById(opened.providerId);
      const speaks: Dialect | undefined =
        provider?.protocol === "anthropic"
          ? "anthropic"
          : provider?.protocol === "openai"
            ? "openai"
            : undefined;
      if (!provider || provider.unavailable || speaks !== dialect) {
        return problem(
          400,
          "That model connection does not speak this protocol.",
        );
      }
      baseUrl = opened.baseUrl;
      apiKey = opened.apiKey;
      providerName = provider.name;
      send = options.fetchFor
        ? await options.fetchFor(grant.actorId)
        : fetchImpl;
    }

    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_REQUEST_BYTES)
      return problem(413, "That request is too large.");
    const body =
      request.method === "GET" ? undefined : await request.arrayBuffer();
    if (body && body.byteLength > MAX_REQUEST_BYTES) {
      return problem(413, "That request is too large.");
    }

    const base = baseUrl.replace(/\/+$/, "");
    const search = new URL(request.url).search;
    const target =
      dialect === "anthropic"
        ? `${base}/v1/${rest}${search}`
        : `${base}/${rest}${search}`;

    const headers = new Headers();
    for (const name of FORWARD_REQUEST) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    // The person's key goes on here, and only here. What the bot sent, the grant, goes no further.
    if (dialect === "anthropic") {
      headers.set(
        "anthropic-version",
        request.headers.get("anthropic-version") ?? ANTHROPIC_VERSION,
      );
      if (apiKey) headers.set("x-api-key", apiKey);
    } else if (apiKey) {
      headers.set("authorization", `Bearer ${apiKey}`);
    }

    let upstream: Response;
    try {
      const dispatch = (payload?: ArrayBuffer | string) =>
        send(target, {
          method: request.method,
          headers,
          ...(payload === undefined ? {} : { body: payload }),
          signal: request.signal,
        });
      /*
       * A hired digital employee's request for a model comes through here, and a model that takes no
       * images must not break its conversation either (desk #83); see `image-fallback.ts`. Only a
       * JSON body is read as text, and only when it could hold an image: the bytes go on untouched
       * otherwise.
       */
      const json =
        body &&
        (request.headers.get("content-type") ?? "").includes("application/json")
          ? new TextDecoder().decode(body)
          : undefined;
      upstream =
        json === undefined
          ? await dispatch(body)
          : await sendWithModelLimits(target, json, (limited) =>
              sendWithImageFallback(target, limited, (payload) =>
                dispatch(payload === json ? body : payload),
              ),
            );
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      if (error instanceof StarterBusyError) {
        const busy = problem(503, error.message);
        busy.headers.set("retry-after", String(error.retryAfterSeconds));
        return busy;
      }
      const refused =
        error instanceof Error && error.name === "EndpointNotAllowedError";
      return problem(
        502,
        refused
          ? "This deployment will not contact that model address."
          : starter && send === starter.fetch
            ? "The starter model is not answering right now. Try again in a minute, or add your own model in Settings, then Models."
            : `Could not reach ${providerName}. Check the connection in Settings, then Models.`,
      );
    }

    const out = new Headers();
    for (const name of FORWARD_RESPONSE) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: out,
    });
  }

  app.all("/openai/v1/*", (context) =>
    forward(
      context.req.raw,
      "openai",
      new URL(context.req.url).pathname.replace(/^.*\/openai\/v1\//, ""),
    ),
  );
  app.all("/anthropic/v1/*", (context) =>
    forward(
      context.req.raw,
      "anthropic",
      new URL(context.req.url).pathname.replace(/^.*\/anthropic\/v1\//, ""),
    ),
  );
  return app;
}
