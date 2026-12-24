import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AbstractAgent, RunAgentInput } from "@ag-ui/client";
import { LLMock } from "@copilotkit/aimock";
import { RUN_LIMITS_PROP } from "../../shared/run-limits";
import { RunLimitsAgent } from "../src/agents/run-limits";
import { buildAgents, standingRoleMessage } from "../src/copilot";

/**
 * Where the note on what is left ends up: at the end of what the model reads, and at an endpoint only
 * when BlackArk's own Bot is behind it.
 */

const NOTE = "[Note from ArkAgent] Phone balance: €12.40";
const MODEL = { provider: "openai" as const, defaultModel: "gpt-5.6-terra" };

const saved: Record<string, string | undefined> = {};
const KEYS = [
  "OPENAI_BASE_URL",
  "MANAGED_AGENT_TOKEN",
  "MANAGED_AGENT_AG_UI_URL",
  "PICKED_HARNESS_URL",
];
beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
});
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const input = (messages: unknown[]): RunAgentInput =>
  ({
    threadId: "thread-1",
    runId: "run-1",
    messages,
    tools: [],
    context: [],
    state: {},
    forwardedProps: {},
  }) as unknown as RunAgentInput;

const said = (id: string, role: string, content: string) => ({
  id,
  role,
  content,
});

const finish = (agent: AbstractAgent, run: RunAgentInput) =>
  new Promise<void>((resolve, reject) =>
    agent.run(run).subscribe({ complete: resolve, error: reject }),
  );

describe("an employee this server runs itself", () => {
  test("reads the note last, and everything in front of it is what it was without one", async () => {
    const recorder = new LLMock();
    try {
      process.env.OPENAI_BASE_URL = await recorder.start();
      recorder.onMessage(/.*/, { type: "text", content: "Done." });
      const agents = await buildAgents(
        [
          {
            id: "assistant",
            name: "Assistant",
            type: "built_in",
            systemPrompt: "Be helpful.",
          },
        ],
        MODEL,
        "synthetic-model-key",
      );
      const agent = agents.assistant;
      if (!agent) throw new Error("no assistant");
      const run = input([
        said("m1", "user", "Hello"),
        said("m2", "assistant", "Hi"),
        said("m3", "user", "Call the supplier"),
      ]);
      // The runtime clones an agent before every run.
      await finish(new RunLimitsAgent(agent, async () => null).clone(), run);
      await finish(new RunLimitsAgent(agent, async () => NOTE).clone(), run);

      const [without, withNote] = recorder
        .getRequests()
        .map(
          (request) =>
            (request.body as unknown as { messages: unknown[] }).messages,
        );
      expect(withNote?.slice(0, -1)).toEqual(without?.slice(0, -1) ?? []);
      expect(JSON.stringify(without)).not.toContain("Note from ArkAgent");
      expect(JSON.stringify(withNote?.slice(0, -1))).not.toContain(
        "Note from ArkAgent",
      );
      const last = JSON.stringify(withNote?.at(-1));
      expect(last).toContain("Call the supplier");
      expect(last).toContain("Phone balance: €12.40");
    } finally {
      await recorder.stop();
    }
  });
});

describe("an employee at an endpoint", () => {
  async function sentTo(own: boolean) {
    const requests: { forwardedProps?: Record<string, unknown> }[] = [];
    const bodies: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const body = await request.text();
        bodies.push(body);
        const run = JSON.parse(body);
        requests.push(run);
        const { threadId, runId } = run;
        return new Response(
          [
            { type: "RUN_STARTED", threadId, runId },
            { type: "RUN_FINISHED", threadId, runId },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    try {
      const endpoint = `http://localhost:${server.port}/ag-ui`;
      process.env.MANAGED_AGENT_TOKEN = "synthetic-agent-token";
      process.env.MANAGED_AGENT_AG_UI_URL = own
        ? endpoint
        : "http://localhost:1/ag-ui";
      delete process.env.PICKED_HARNESS_URL;
      const agents = await buildAgents(
        [
          {
            id: "risk",
            name: "Risk",
            type: "remote_ag_ui",
            endpoint,
            headers: { "x-openbot-agent-token": "synthetic-agent-token" },
            standingMessage: standingRoleMessage({
              id: "risk",
              name: "Risk",
              title: "Risk",
              roleDescription: "Investigate.",
            }),
          },
        ],
        MODEL,
        null,
      );
      const agent = agents.risk;
      if (!agent) throw new Error("no risk");
      await finish(
        new RunLimitsAgent(agent, async () => NOTE).clone(),
        input([said("m1", "user", "Hello")]),
      );
      return { sent: requests[0], body: bodies[0] };
    } finally {
      await server.stop(true);
    }
  }

  test("BlackArk's own Bot is given the note beside the run, not in the conversation", async () => {
    const { sent } = await sentTo(true);
    expect(sent?.forwardedProps?.[RUN_LIMITS_PROP]).toBe(NOTE);
    expect(
      JSON.stringify((sent as { messages?: unknown } | undefined)?.messages),
    ).not.toContain("Note from ArkAgent");
  });

  test("somebody else's server is sent nothing of it", async () => {
    const { body } = await sentTo(false);
    expect(body).toContain("Hello");
    expect(body).not.toContain("12.40");
    expect(body).not.toContain(RUN_LIMITS_PROP);
  });
});
