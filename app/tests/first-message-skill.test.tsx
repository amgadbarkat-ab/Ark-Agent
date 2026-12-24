import "./channel-new-error-state.fixture";

import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { type RunAgentInput, RunAgentInputSchema } from "@ag-ui/core";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChannelChat } from "@/components/channels/channel-chat";
import { pluginKeys } from "@/lib/plugins/queries";
import { queryClient } from "@/query-client";
import { Route as ChannelNewRoute } from "@/routes/_authed/_app/channel/new";
import { settleReactWork } from "./settle-react-work";

/**
 * A `/skill` PICKED IN THE MESSAGE THAT STARTS A CONVERSATION.
 *
 * The menu on `/channel/new` offered the employee's skills, and the message went out without the
 * instructions of the one picked: only its text crossed from the screen it was typed on to the
 * conversation it opened. The same happened when an `@` in an open conversation sent the message to
 * somebody else, and there the files on the message were left behind too.
 *
 * The real screens, the real composer and the real conversation; only HTTP is synthetic. What is
 * asserted is the run that reaches the server, because that is what the employee reads.
 */

const NativeResponse = globalThis.Response;
const NativeFormData = globalThis.FormData;
const NativeFile = globalThis.File;

const AGENTS = [
  { id: "support", name: "Customer Support", title: "Support" },
  { id: "chief", name: "Chief of Operations", title: "Operations" },
];

/** What each employee holds. The two versions of `refund` differ, so the test can tell whose ran. */
let skills: Record<string, { slug: string; instructions: string }[]> = {};
let starts: string[][] = [];
let runs: RunAgentInput[] = [];
let uploads: { channelId: string; name: string; text: string }[] = [];
let failUploadsTo: string | null = null;
let deleted: string[] = [];

let originalFetch: typeof fetch;
let originalRangeRect: Range["getBoundingClientRect"];

function sse(events: unknown[]) {
  return new NativeResponse(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

async function answer(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
    "http://localhost",
  );
  const path = url.pathname;
  const method = init?.method ?? "GET";

  if (path === "/api/agents") return NativeResponse.json({ agents: AGENTS });
  const granted = /^\/api\/plugins\/for\/([^/]+)$/.exec(path);
  if (granted) {
    return NativeResponse.json({
      tools: [],
      skills: (skills[String(granted[1])] ?? []).map((skill) => ({
        title: skill.slug,
        summary: `Summary of ${skill.slug}`,
        ...skill,
      })),
    });
  }
  if (path === "/api/channels" && method === "POST") {
    const { agentIds } = JSON.parse(String(init?.body)) as {
      agentIds: string[];
    };
    starts.push(agentIds);
    const id = `started-${starts.length}`;
    return NativeResponse.json({
      channel: {
        id,
        name: "Started",
        agentIds,
        threadId: `thread-${id}`,
        active: true,
        lastMessageAt: null,
      },
    });
  }
  const conversation = /^\/api\/channels\/([^/]+)$/.exec(path);
  if (conversation && method === "DELETE") {
    deleted.push(String(conversation[1]));
    return new NativeResponse(null, { status: 204 });
  }
  const upload = /^\/api\/channels\/([^/]+)\/attachments$/.exec(path);
  if (upload && method === "POST") {
    const channelId = String(upload[1]);
    if (channelId === failUploadsTo) {
      return NativeResponse.json(
        { error: "That file could not be stored." },
        { status: 500 },
      );
    }
    if (!(init?.body instanceof NativeFormData)) throw new Error("No form.");
    const file = init.body.get("file");
    if (!(file instanceof NativeFile)) throw new Error("No file.");
    uploads.push({ channelId, name: file.name, text: await file.text() });
    return NativeResponse.json({
      id: `file-${uploads.length}`,
      name: file.name,
      mimeType: "text/plain",
    });
  }
  if (path.startsWith("/api/attachments/") && method === "DELETE") {
    deleted.push(path.slice("/api/attachments/".length));
    return new NativeResponse(null, { status: 204 });
  }
  const stored = /^\/api\/attachments\/file-(\d+)$/.exec(path);
  if (stored && method === "GET") {
    return new NativeResponse(uploads[Number(stored[1]) - 1]?.text, {
      headers: { "content-type": "text/plain" },
    });
  }
  if (path.endsWith("/info"))
    return NativeResponse.json({
      version: "fixture",
      agents: Object.fromEntries(
        AGENTS.map(({ id }) => [
          id,
          { description: "Fixture", capabilities: {} },
        ]),
      ),
      mode: "sse",
      telemetryDisabled: true,
    });
  if (path.endsWith("/connect"))
    return sse([
      { type: "RUN_STARTED", threadId: "join", runId: "join" },
      { type: "MESSAGES_SNAPSHOT", messages: [] },
      { type: "RUN_FINISHED", threadId: "join", runId: "join" },
    ]);
  if (path.endsWith("/run")) {
    const request = input instanceof Request ? input : new Request(url, init);
    const body = RunAgentInputSchema.parse(await request.json());
    runs.push(body);
    const { threadId, runId } = body;
    return sse([
      { type: "RUN_STARTED", threadId, runId },
      { type: "RUN_FINISHED", threadId, runId },
    ]);
  }
  if (path === "/api/voice/sessions")
    return NativeResponse.json({ sessions: [], nextCursor: null });
  if (/\/threads\/[^/]+\/messages$/.test(path))
    return NativeResponse.json({ messages: [] });
  // Anything else these screens ask for is something they can do without.
  return new NativeResponse(null, { status: 404 });
}

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://localhost/" });
  // Bun's own multipart pieces: the upload here is read back, which happy-dom's cannot do.
  globalThis.FormData = NativeFormData;
  globalThis.File = NativeFile;
  // prompt-area draws no menu at a caret without a size, and happy-dom does no layout.
  originalRangeRect = Range.prototype.getBoundingClientRect;
  Range.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 40, y: 600, width: 1, height: 18 });
  originalFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(answer, {
    preconnect: originalFetch.preconnect,
  });
});

afterEach(async () => {
  cleanup();
  await settleReactWork();
  queryClient.clear();
  starts = [];
  runs = [];
  uploads = [];
  skills = {};
  failUploadsTo = null;
  deleted = [];
});

afterAll(async () => {
  await settleReactWork();
  globalThis.fetch = originalFetch;
  Range.prototype.getBoundingClientRect = originalRangeRect;
  GlobalRegistrator.unregister();
});

const rootRoute = createRootRoute({ component: Outlet });
const authedRoute = createRoute({
  id: "/_authed",
  getParentRoute: () => rootRoute,
  component: Outlet,
});
const appRoute = createRoute({
  id: "/_app",
  getParentRoute: () => authedRoute,
  component: Outlet,
});
const channelNewRoute = ChannelNewRoute.update({
  id: "/channel/new",
  path: "/channel/new",
  getParentRoute: () => appRoute,
} as Parameters<typeof ChannelNewRoute.update>[0]);
const channelRoute = createRoute({
  path: "/channel/$channelId",
  getParentRoute: () => appRoute,
  component: function Conversation() {
    const { channelId } = channelRoute.useParams();
    const agentId = starts[Number(channelId.split("-")[1]) - 1]?.[0];
    const runtimeAgentId = agentId ?? "support";
    return (
      <ChannelChat
        channel={{
          id: channelId,
          name: channelId,
          agentIds: [runtimeAgentId],
          threadId: `thread-${channelId}`,
          active: true,
          lastMessageAt: null,
        }}
        key={channelId}
        runtimeAgentId={runtimeAgentId}
      />
    );
  },
});
const routeTree = rootRoute.addChildren([
  authedRoute.addChildren([
    appRoute.addChildren([channelNewRoute, channelRoute]),
  ]),
]);

function open(path: string) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <CopilotKitProvider runtimeUrl="http://localhost/api/copilotkit">
        <RouterProvider
          router={createRouter({
            routeTree,
            history: createMemoryHistory({ initialEntries: [path] }),
          })}
        />
      </CopilotKitProvider>
    </QueryClientProvider>,
  );
  return {
    view,
    user: userEvent.setup({ document: view.container.ownerDocument }),
  };
}

type Opened = ReturnType<typeof open>;

/** Type a trigger and pick from the menu it opens, leaving the caret where a browser does. */
async function pick({ view, user }: Opened, typed: string, option: RegExp) {
  const editor = await view.findByRole("textbox", { name: "Message" });
  await user.type(editor, typed);
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  fireEvent.input(editor);
  await user.click(await view.findByRole("option", { name: option }));
}

async function send({ view, user }: Opened, words: string) {
  await user.type(view.getByRole("textbox", { name: "Message" }), words);
  await user.click(await view.findByRole("button", { name: "Send message" }));
}

test("a skill picked in the first message reaches the employee with its instructions", async () => {
  skills = {
    support: [{ slug: "refund", instructions: "Check the order date first." }],
  };
  const screen = open("/channel/new?agent=support");
  await pick(screen, "/ref", /refund/);
  await send(screen, " for order 12");

  await waitFor(() => expect(runs).toHaveLength(1));
  expect(starts).toEqual([["support"]]);
  expect(runs[0]?.messages).toMatchObject([
    {
      // Which skill was picked, as data: the server reads this and never the words of a message.
      id: expect.stringMatching(/^picked-skill:refund:/),
      role: "system",
      content: "Check the order date first.",
    },
    { role: "user", content: expect.stringContaining("for order 12") },
  ]);
});

test("a skill typed at the start of a message counts, and one inside pasted text does not", async () => {
  skills = {
    support: [{ slug: "refund", instructions: "Check the order date first." }],
  };
  const picks = (index: number) =>
    runs[index]?.messages.filter(({ role }) => role === "system").length;

  const screen = open("/channel/open");
  // The grant list has to be here before the message is sent, as it is for anybody who can type.
  await screen.view.findByRole("textbox", { name: "Message" });
  await waitFor(() =>
    expect(
      queryClient.getQueryData(pluginKeys.forAgent("support")),
    ).toBeDefined(),
  );
  await send(screen, "He wrote: please use /refund today");
  await waitFor(() => expect(runs).toHaveLength(1));
  expect(picks(0)).toBe(0);

  await send(screen, "/refund for order 12");
  await waitFor(() => expect(runs).toHaveLength(2));
  expect(runs[1]?.messages.at(-2)?.id).toMatch(/^picked-skill:refund:/);
});

test("a skill typed at the start of a first message counts, and a name that is no skill is only words", async () => {
  skills = {
    support: [{ slug: "refund", instructions: "Check the order date first." }],
  };
  const screen = open("/channel/new?agent=support");
  await screen.view.findByRole("textbox", { name: "Message" });
  await send(screen, "/refund for order 12");
  await waitFor(() => expect(runs).toHaveLength(1));
  expect(runs[0]?.messages[0]?.id).toMatch(/^picked-skill:refund:/);
  screen.view.unmount();

  const other = open("/channel/new?agent=support");
  await other.view.findByRole("textbox", { name: "Message" });
  await send(other, "/tmp is full");
  await waitFor(() => expect(runs).toHaveLength(2));
  expect(runs[1]?.messages).toHaveLength(1);
});

test("an @ to somebody else sends the skill as the employee addressed holds it", async () => {
  skills = {
    support: [{ slug: "refund", instructions: "Support's own steps." }],
    chief: [{ slug: "refund", instructions: "The Chief's own steps." }],
  };
  const screen = open("/channel/open");
  await pick(screen, "/ref", /refund/);
  await pick(screen, " @Chief", /Chief of Operations/);
  await send(screen, " please");

  await waitFor(() => expect(runs).toHaveLength(1));
  expect(starts).toEqual([["chief"]]);
  expect(runs[0]?.messages).toMatchObject([
    { role: "system", content: "The Chief's own steps." },
    { role: "user" },
  ]);
});

test("a skill the employee addressed does not hold stops the message and says so", async () => {
  skills = {
    support: [{ slug: "refund", instructions: "Support's own steps." }],
  };
  const screen = open("/channel/open");
  await pick(screen, "/ref", /refund/);
  await pick(screen, " @Chief", /Chief of Operations/);
  await send(screen, " please");

  await screen.view.findByText(/does not have the skill \/refund/);
  // Nothing was started, and the words are back in the box to be changed.
  expect(starts).toEqual([]);
  expect(runs).toEqual([]);
  await waitFor(() =>
    expect(
      screen.view.getByRole("textbox", { name: "Message" }).textContent,
    ).toContain("please"),
  );
});

async function attachOrders(screen: Opened) {
  await screen.view.findByRole("textbox", { name: "Message" });
  const picker =
    screen.view.container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("This conversation offers no file picker.");
  await screen.user.upload(
    picker,
    new File(["order 12, late"], "orders.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploads).toHaveLength(1));
}

test("files on a message for somebody else go with it", async () => {
  const screen = open("/channel/open");
  await attachOrders(screen);
  await pick(screen, "@Chief", /Chief of Operations/);
  await send(screen, " see this");

  await waitFor(() => expect(runs).toHaveLength(1));
  // A file belongs to the conversation it was added to, so the new one gets its own copy.
  expect(uploads).toEqual([
    { channelId: "open", name: "orders.txt", text: "order 12, late" },
    { channelId: "started-1", name: "orders.txt", text: "order 12, late" },
  ]);
  expect(JSON.stringify(runs[0]?.messages)).toContain(
    "/api/attachments/file-2",
  );
  // And only the copy is kept.
  expect(deleted).toEqual(["file-1"]);
});

test("a file that cannot go with it keeps the message in the box and says why", async () => {
  failUploadsTo = "started-1";
  const screen = open("/channel/open");
  await attachOrders(screen);
  await pick(screen, "@Chief", /Chief of Operations/);
  await send(screen, " see this");

  await screen.view.findByText("That file could not be stored.");
  expect(runs).toEqual([]);
  await waitFor(() =>
    expect(
      screen.view.getByRole("textbox", { name: "Message" }).textContent,
    ).toContain("see this"),
  );
  // The conversation that was made for it is taken away again, not left empty in the list.
  expect(deleted).toEqual(["started-1"]);
  // And the file is still on the message, ready to be sent again.
  expect(screen.view.getByText("orders.txt")).toBeTruthy();
});
