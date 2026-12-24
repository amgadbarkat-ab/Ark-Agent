import type { BaseEvent, RunAgentInput } from "@ag-ui/core";
import { EventEncoder } from "@ag-ui/encoder";
import { ChatAnthropic } from "@langchain/anthropic";
import { type AIMessage, ToolMessage } from "@langchain/core/messages";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import {
  END,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { serve } from "bun";
import { hasManagedAgentToken } from "../../shared/agent-authorisation";
import { keepAlive } from "../../shared/keep-alive";
import { listenPort } from "../../shared/listen-port";
import {
  decodeModelOverride,
  MODEL_HEADER,
  type ModelOverride,
} from "../../shared/model-header";
import { fitToWindow } from "../../shared/prompt-budget";
import { describeRun, hostOf, openingOf } from "../../shared/run-summary";
import { withSingleTypes } from "../../shared/tool-schema";
import { toLangChainMessages } from "./history";
import { apiKeyOrPlaceholder, KEY_VARIABLE, keyIsRequired } from "./model-key";
import { readReasoningEffort } from "./model-options";
import {
  buildOverrideModel,
  messageProviderFor,
  resolveOverride,
} from "./model-override";
import { streamRun } from "./stream";
import { toolAnswer } from "./tool-answer";

/**
 * The same Bot, on a framework.
 *
 * `agent-bot` is a proof of concept written against a model SDK; this process uses framework integrations while
 * keeping the same AG-UI endpoint contract.
 *
 * A Bot is a registry row pointing at an AG-UI endpoint, so adding a framework does not require
 * server changes.
 *
 * The model API stops being ours. `agent-bot` speaks `/v1/chat/completions` by hand, which is why
 * gpt-5.6 costs it a rewritten streaming loop: those models reject function tools on that endpoint
 * unless reasoning is turned off, and turning reasoning off on a Bot that has to decide when to ask
 * a person for help is the wrong trade. Here it is `useResponsesApi`, one line, because the
 * migration belongs to the people who maintain the integration.
 *
 * The tool loop still runs on the client, exactly as it does in `agent-bot`: a Bot's actions happen
 * on a browser the person is watching, and the surface remains the place that executes those tools.
 * The graph provides model orchestration without changing that contract.
 */

const resolvedPort = listenPort(process.env.PORT, 4201);
if (!resolvedPort.ok) {
  console.error(resolvedPort.reason);
  process.exit(1);
}
const PORT = resolvedPort.port;
const MANAGED_AGENT_TOKEN = process.env.MANAGED_AGENT_TOKEN?.trim();
if (!MANAGED_AGENT_TOKEN) {
  console.error(
    "MANAGED_AGENT_TOKEN is not set. This process holds a model credential and will not start without a token for OpenBot's server.",
  );
  process.exit(1);
}

/**
 * Which model drives this Bot, and from whom.
 *
 * The framework integration owns provider-specific HTTP and streaming details. The proof-of-concept Bot
 * speaks one provider's HTTP API
 * directly, so changing provider there means rewriting its streaming loop and its message
 * translation. Here it is a name and a key, because the integrations already exist and are
 * maintained by the people whose API it is.
 *
 * Each provider reads its own key. A deployment that only runs Anthropic never needs an OpenAI key,
 * which is the point of making this configurable rather than assuming one vendor.
 *
 * The default is unchanged so the two shipped Bots stay comparable out of the box.
 */
const PROVIDER = (process.env.BOT_PROVIDER ?? "openai").toLowerCase();
/*
 * An unset model and an empty one are the same thing.
 *
 * `??` only catches undefined, and a compose file passing `BOT_MODEL: ${BOT_MODEL:-}` hands this an
 * empty string, which is a value. The agent then asked its provider for a model named "" and the
 * run died with "you must provide a model parameter", which reads as a broken Bot rather than as
 * missing configuration.
 */
const MODEL = process.env.BOT_MODEL?.trim() || defaultModelFor(PROVIDER);
/**
 * OpenAI only. Its newer models require the Responses API, which the integration handles.
 *
 * Inferred from the model rather than left to a separate switch. `gpt-5.6-*` rejects function tools
 * on `/v1/chat/completions`, so a deployment that set `BOT_MODEL` to one and did not also know about
 * this flag got a Bot that started, looked healthy, and failed on its first tool call. The switch is
 * still honoured, so a model this list has not heard of can be told to use it.
 */
const NEEDS_RESPONSES_API = /^gpt-5\.[6-9]|^gpt-[6-9]/.test(MODEL);
const USE_RESPONSES_API =
  process.env.BOT_RESPONSES_API === "true" || NEEDS_RESPONSES_API;
/**
 * OpenAI only, and the same variable the API server reads for its built-in agents.
 *
 * Unset, `openai` means OpenAI. Set, it means any endpoint speaking that API: a gateway in front of
 * several providers, a proxy, or a model on hardware you control. The integration owns the HTTP, so
 * this is a base URL rather than another provider branch, and `BOT_MODEL` is sent verbatim because
 * an endpoint names its own catalogue.
 */
const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL?.trim() || undefined;
/**
 * The same idea for the other two providers, under the names the API server already reads.
 *
 * Sharing the variable names is the point: one line moves the built-in agents and this Bot
 * together, and a deployment cannot end up with half of itself pointed somewhere else.
 */
const ANTHROPIC_BASE_URL = process.env.ANTHROPIC_BASE_URL?.trim() || undefined;
const GOOGLE_BASE_URL =
  process.env.GOOGLE_GENERATIVE_AI_BASE_URL?.trim() || undefined;

/**
 * OpenAI only, and Responses API only: how hard this Bot is allowed to think.
 *
 * Checked here rather than sent onward and forgotten. An effort the API does not have is dropped
 * somewhere down the stack, and a Bot that starts, looks healthy and then thinks for as long as it
 * likes is a worse outcome than one that refuses to start and says why.
 */
const { effort: REASONING_EFFORT, problem: REASONING_PROBLEM } =
  readReasoningEffort(process.env.BOT_REASONING_EFFORT);
if (REASONING_PROBLEM) {
  console.error(REASONING_PROBLEM);
  process.exit(1);
}
/*
 * The two ways this setting would reach an API with nowhere to put it.
 *
 * Anthropic and Google express thinking budgets differently, and on `/v1/chat/completions` the
 * field does not exist at all. Refusing is the same call the issue makes about invalid values:
 * configuration that goes nowhere is worse than configuration that is absent, because the Bot looks
 * configured either way. Both messages name the variable that would make it work.
 */
if (REASONING_EFFORT && PROVIDER !== "openai") {
  console.error(
    `BOT_REASONING_EFFORT is OpenAI's setting, and BOT_PROVIDER=${PROVIDER}. Unset it, or set BOT_PROVIDER=openai.`,
  );
  process.exit(1);
}
if (REASONING_EFFORT && !USE_RESPONSES_API) {
  console.error(
    `BOT_REASONING_EFFORT needs the Responses API, and BOT_MODEL=${MODEL} is not being run on it. Use a model that requires it, or set BOT_RESPONSES_API=true.`,
  );
  process.exit(1);
}

function defaultModelFor(provider: string): string {
  if (provider === "anthropic") return "claude-sonnet-4-6";
  if (provider === "google") return "gemini-2.5-flash";
  return "gpt-5.5";
}

/**
 * The key this provider needs, checked at startup rather than on the first run.
 *
 * Refusing to start matches the computer-token posture:
 * a missing key should fail in front of whoever is deploying, not as a conversation that errors in
 * front of somebody trying to use it.
 */
/**
 * `BOT_PROVIDER=none` is a deployment that supplies no model of its own: every person brings theirs,
 * and a run with none says so instead of reaching for a key nobody configured. It is its own value
 * rather than a missing key because a missing key is a mistake, and this is a decision.
 */
const NO_DEPLOYMENT_MODEL = PROVIDER === "none";
const keyVariable = KEY_VARIABLE[PROVIDER];
if (!keyVariable && !NO_DEPLOYMENT_MODEL) {
  console.error(
    `BOT_PROVIDER=${PROVIDER} is not one this Bot knows. Use openai, anthropic, google or none.`,
  );
  process.exit(1);
}
const API_KEY = keyVariable ? process.env[keyVariable]?.trim() : undefined;
// Unless an endpoint was named to answer instead: see `keyIsRequired`.
if (
  !NO_DEPLOYMENT_MODEL &&
  !API_KEY &&
  keyIsRequired(PROVIDER, OPENAI_BASE_URL)
) {
  console.error(
    `${keyVariable} is not set, and BOT_PROVIDER=${PROVIDER} needs it. This Bot cannot answer without a model.`,
  );
  process.exit(1);
}

/**
 * Every tool comes from the caller. This service publishes none of its own, on purpose.
 *
 * Same rule as `agent-bot`: a new capability on the front end needs no change here.
 */
function toBoundTools(input: RunAgentInput) {
  if (!input.tools?.length) return [];
  return input.tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      // The model on this computer cannot read a list of types; see `shared/tool-schema.ts`.
      parameters: (LOCAL_MODEL
        ? withSingleTypes(tool.parameters)
        : tool.parameters) as Record<string, unknown>,
    },
  }));
}

/** The desktop writes the window only for the model it runs on this computer. */
const LOCAL_MODEL = Boolean(process.env.BOT_CONTEXT_TOKENS?.trim());

/**
 * The chat model, from whichever provider this deployment chose.
 *
 * Every one of these binds tools the same way and streams the same way, which is exactly why the
 * rest of this file does not know which one it got.
 */
function buildModel(override?: ModelOverride) {
  // The person's own choice for this run wins over what the deployment started with.
  if (override) return buildOverrideModel(override);
  if (NO_DEPLOYMENT_MODEL) {
    throw new Error(
      "No model is connected yet. Open Settings, then Models, to connect one.",
    );
  }
  if (PROVIDER === "anthropic") {
    return new ChatAnthropic({
      model: MODEL,
      apiKey: apiKeyOrPlaceholder(API_KEY),
      streaming: true,
      ...(ANTHROPIC_BASE_URL ? { anthropicApiUrl: ANTHROPIC_BASE_URL } : {}),
    });
  }
  if (PROVIDER === "google") {
    return new ChatGoogleGenerativeAI({
      model: MODEL,
      apiKey: apiKeyOrPlaceholder(API_KEY),
      streaming: true,
      ...(GOOGLE_BASE_URL ? { baseUrl: GOOGLE_BASE_URL } : {}),
    });
  }
  return new ChatOpenAI({
    model: MODEL,
    apiKey: apiKeyOrPlaceholder(API_KEY),
    streaming: true,
    ...(OPENAI_BASE_URL ? { configuration: { baseURL: OPENAI_BASE_URL } } : {}),
    ...(USE_RESPONSES_API ? { useResponsesApi: true } : {}),
    /*
     * `reasoning.effort`, not the `reasoningEffort` convenience field: the integration deprecated
     * the latter in favour of merging it into this object, and one of them is the one that survives.
     */
    ...(REASONING_EFFORT ? { reasoning: { effort: REASONING_EFFORT } } : {}),
  });
}

/**
 * Where this Bot runs a tool.
 *
 * Not the vendor: this deployment. A Bot that called an MCP server directly would be a Bot that
 * walked around the grant, the policy and the audit row, and those are the product. So the loop runs
 * here, in this process, and every call it makes goes back through the deployment that granted it.
 */
const TOOL_URL =
  // Numeric, never `localhost`: it resolves to `::1` under Node and `127.0.0.1` under bun, so a
  // name here reaches a different interface depending on what started the process.
  process.env.OPENBOT_TOOL_URL ?? "http://127.0.0.1:3001/api/agent-tools/call";
const TOOL_TOKEN = process.env.AGENT_TOOL_TOKEN ?? "";

async function callTool(
  run: string,
  name: string,
  args: Record<string, unknown>,
  stopped: AbortSignal,
): Promise<string> {
  // Stopped between the model asking and this: nothing is sent.
  stopped.throwIfAborted();
  if (!TOOL_TOKEN) {
    return "Refused. This Bot has no credential for calling tools back through its deployment.";
  }
  if (!run) {
    /*
     * No statement from the deployment about whose run this is, so there is nothing to act on behalf
     * of. Reported as a result rather than thrown: the run continues and says what it could not do.
     */
    return "Refused. This run carried no signed statement of which Bot and person it is for.";
  }
  try {
    const response = await fetch(TOOL_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-openbot-agent-token": TOOL_TOKEN,
      },
      /*
       * The deployment's own statement, handed straight back.
       *
       * The Bot and the actor used to be sent from here, which meant this process asserted who it was
       * acting for. It is not in a position to know, and anything holding the token could claim
       * anything, so the deployment says it and this only carries the note.
       */
      body: JSON.stringify({ name, args, run }),
      // Stops the waiting. What the deployment had already begun may still finish there.
      signal: stopped,
    });
    return await toolAnswer(response);
  } catch (error) {
    // Not a tool that failed: a run that is over, with no model left to tell.
    stopped.throwIfAborted();
    // Reported to the model as a result rather than thrown: the run continues and says what broke.
    return `That tool could not be called: ${
      error instanceof Error ? error.message : "unknown error"
    }`;
  }
}

/**
 * The deployment's signed statement of what this run is.
 *
 * Opaque here on purpose: this process cannot read it and has no reason to. It carries it back when it
 * calls a tool, and the deployment that signed it is the only thing that can open it.
 */
function runAssertionOf(input: RunAgentInput): string {
  const props = input.forwardedProps as { openbotRun?: unknown } | undefined;
  return typeof props?.openbotRun === "string" ? props.openbotRun : "";
}

/**
 * The tools this deployment runs, as opposed to the ones the surface draws.
 *
 * Both arrive in the same list and no naming rule separates them, so the deployment names its own.
 * Absent, nothing is treated as the deployment's: a Bot that guessed wrong would either apologise for
 * a component it did show, or quietly report a governed tool as drawn without ever calling it. The
 * first is embarrassing and the second is a lie about governance, so an unmarked run does neither.
 */
function deploymentToolsOf(input: RunAgentInput): Set<string> {
  const props = input.forwardedProps as
    | { openbotDeploymentTools?: unknown }
    | undefined;
  const names = props?.openbotDeploymentTools;
  return new Set(
    Array.isArray(names)
      ? names.filter((name) => typeof name === "string")
      : [],
  );
}

/** Did the model reach for something the surface owns rather than something this deployment runs? */
function callsTheSurface(
  calls: { name: string }[],
  ours: Set<string>,
): boolean {
  return calls.some((call) => !ours.has(call.name));
}

/**
 * The graph, with the tool loop where it belongs.
 *
 * The loop used to run in the browser: this emitted a call, ended the run, and waited for a surface
 * to execute it and start another. That made a watching browser a requirement for a Bot to do
 * anything, which rules out an embed, a schedule, and anything unattended.
 *
 * Now it answers, calls what it needs, reads the results and answers again, which is what a harness
 * is for. `recursionLimit` bounds a model that would otherwise call tools in a circle.
 */
function buildGraph(
  input: RunAgentInput,
  stopped: AbortSignal,
  override?: ModelOverride,
) {
  const model = buildModel(override);
  const run = runAssertionOf(input);

  const tools = toBoundTools(input);
  const bound = tools.length > 0 ? model.bindTools(tools) : model;
  const ours = deploymentToolsOf(input);

  return new StateGraph(MessagesAnnotation)
    .addNode("answer", async (state) => ({
      messages: [await bound.invoke(state.messages, { signal: stopped })],
    }))
    .addNode("tools", async (state) => {
      const last = state.messages.at(-1) as AIMessage;
      const results = await Promise.all(
        /*
         * Only this deployment's own tools. A component is drawn by the surface, and a decision is
         * answered there by a person, so neither is executed here and neither gets a result invented
         * here. The run ends instead, and the surface starts the next one carrying what it produced.
         */
        (last.tool_calls ?? [])
          .filter((call) => ours.has(call.name))
          .map(async (call) => {
            const text = await callTool(
              run,
              call.name,
              (call.args ?? {}) as Record<string, unknown>,
              stopped,
            );
            return new ToolMessage({
              content: text,
              tool_call_id: call.id ?? call.name,
              name: call.name,
            });
          }),
      );
      return { messages: results };
    })
    .addEdge(START, "answer")
    .addConditionalEdges("answer", (state) => {
      const last = state.messages.at(-1) as AIMessage | undefined;
      const calls = last?.tool_calls ?? [];
      if (calls.length === 0) return END;
      /*
       * A call the surface owns ends the run.
       *
       * This is how a tool that lives in the browser is supposed to work: the Bot asks for it, the
       * run finishes, the surface draws it or puts the question to a person, and the surface begins
       * the next run with the answer in hand. Running the loop through it here instead invents a
       * result: the Bot apologises for a chart the person is looking at, and an approval card that
       * has already been answered on its behalf sits waiting for a click that can never land.
       *
       * A turn that asks for both kinds at once ends too, and the model asks again for what it still
       * has no answer to. That is the rarer case and the safe way round: the alternative runs a
       * governed tool whose result nobody is waiting for.
       */
      if (callsTheSurface(calls, ours)) return END;
      return "tools";
    })
    .addEdge("tools", "answer")
    .compile();
}

/**
 * One run, for as long as somebody is there to read it.
 *
 * STOP ARRIVES AS THE END OF THE CONNECTION. When a person presses Stop, OpenBot's server lets go of
 * this request; a person who reloads the page or loses the network does not end it, because it is the
 * server that holds it and not their browser. So a connection that ends before the run does means the
 * run is over, and the model call, the wait for a tool and every step after them end with it. Left
 * running, the employee went on working and spending out of sight.
 */
async function runAgent(
  input: RunAgentInput,
  connection: AbortSignal,
  override?: ModelOverride,
): Promise<Response> {
  const stop = new AbortController();
  const stopped = stop.signal;
  if (connection.aborted) stop.abort();
  connection.addEventListener("abort", () => stop.abort(), { once: true });
  const encoder = new EventEncoder();
  /*
   * A model with a small window is not shown every tool on every turn; see `prompt-budget.ts`.
   * Decided once here so the tools bound to the model and the note telling it what is missing agree.
   */
  const { input: lean, leftOut } = fitToWindow(input, deploymentToolsOf(input));
  const offered = lean.tools ?? [];
  let stopBeating = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const utf8 = new TextEncoder();
      const send = (event: BaseEvent) => {
        // Nobody is reading any more, and a stream that was let go of cannot be written to.
        if (stopped.aborted) return;
        controller.enqueue(utf8.encode(encoder.encodeSSE(event)));
      };

      send({
        type: "RUN_STARTED",
        threadId: input.threadId,
        runId: input.runId,
      } as BaseEvent);

      // A model on this computer can take minutes to read its prompt, and says nothing meanwhile.
      stopBeating = keepAlive((frame) =>
        controller.enqueue(utf8.encode(frame)),
      );
      try {
        // The graph is built and its event stream opened inside `streamRun`, so a failure doing
        // either is reported as RUN_ERROR through the same path as a failure mid-stream.
        await streamRun(
          async () => {
            const messages = toLangChainMessages(
              lean,
              messageProviderFor(override, PROVIDER),
              leftOut,
            );
            // What actually reached the model, so a report of "it does not know its role" can be
            // told apart from "it was never sent".
            const role = String(
              (input.messages ?? []).find(
                (message) =>
                  message.role === "system" || message.role === "developer",
              )?.content ?? "",
            );
            console.info(
              describeRun({
                runId: input.runId,
                model: override?.model ?? MODEL,
                host: hostOf(override?.baseUrl ?? OPENAI_BASE_URL),
                chosen: override !== undefined,
                systemCharacters: String(messages[0]?.content ?? "").length,
                roleOpening: openingOf(role),
                roleCharacters: role.length,
                toolsOffered: offered.map((tool) => tool.name),
                toolsLeftOut: leftOut,
              }),
            );
            return buildGraph(lean, stopped, override).streamEvents(
              { messages },
              { version: "v2", signal: stopped },
            );
          },
          input,
          send,
        );
      } finally {
        stopBeating();
      }

      if (!stopped.aborted) controller.close();
    },
    cancel() {
      stop.abort();
      stopBeating();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": encoder.getContentType(),
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}

serve({
  port: PORT,
  idleTimeout: 120,
  async fetch(request, server) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({
        status: "ok",
        provider: PROVIDER,
        model: MODEL,
        framework: "langgraph",
        responsesApi: USE_RESPONSES_API,
      });
    }

    if (url.pathname === "/ag-ui" && request.method === "POST") {
      if (!hasManagedAgentToken(request, MANAGED_AGENT_TOKEN)) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }
      // A run is as slow as the model: the first message to one on this computer is silent for
      // minutes. Bun would close a connection quiet for `idleTimeout`; the run ends when the model
      // does, or when the server lets go of it (see `runAgent`).
      server.timeout(request, 0);
      const input = (await request.json()) as RunAgentInput;
      const selection = request.headers.get(MODEL_HEADER);
      const override = decodeModelOverride(selection);
      // Absent means this deployment's own model, as every run used before. Present but unreadable
      // is a deployment asking for a model it cannot name, and answering with the deployment's own
      // would spend somebody else's key, so it is refused.
      if (selection && !override) {
        return Response.json(
          { error: "The model selection for this run could not be read." },
          { status: 400 },
        );
      }
      return runAgent(
        input,
        request.signal,
        override ? resolveOverride(override, TOOL_URL) : undefined,
      );
    }

    return Response.json({ error: "Not found." }, { status: 404 });
  },
});

console.info(`agent-langgraph listening on http://127.0.0.1:${PORT}/ag-ui`);
