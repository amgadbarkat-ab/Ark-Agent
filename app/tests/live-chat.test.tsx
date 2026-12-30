import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { environmentManager, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LiveChatButton, LiveChatRow } from "@/components/settings/live-chat";
import { queryClient } from "@/query-client";

/** Chat with BlackArk (Amgad, 19 and 22 Dec 2026), with 24/7 support: write, see the answer, never lose or double a message. */

beforeAll(() => GlobalRegistrator.register());
const originalFetch = global.fetch;
afterEach(() => {
  cleanup();
  queryClient.clear();
  global.fetch = originalFetch;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});
const SLOW = { timeout: 5000 };

type Message = { id: string; at: string; from: string; text: string };

/** The app server: keeps one message per id, and fails the next `lost` sends after taking them. */
function serve(messages: Message[] = [], more: Record<string, unknown> = {}) {
  const state = { messages, lost: 0, sent: [] as string[], asked: 0, on: true };
  const taken = new Set<string>();
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/api/support/chat/available"))
      return Response.json({ available: state.on });
    if (!String(input).includes("/api/support/chat"))
      return new Response(null, { status: 404 });
    state.asked += 1;
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      state.sent.push(body.id);
      if (!taken.has(body.id)) {
        taken.add(body.id);
        state.messages.push({
          id: `m${state.messages.length + 1}`,
          at: new Date().toISOString(),
          from: "you",
          text: body.text,
        });
      }
      if (state.lost > 0) {
        state.lost -= 1;
        return Response.json(
          {
            error:
              "BlackArk could not be reached. Check the internet connection and try again.",
          },
          { status: 502 },
        );
      }
    }
    return Response.json({
      chat: {
        status: state.messages.length ? "open" : "none",
        caseNumber: null,
        canWrite: true,
        messages: [...state.messages],
        ...more,
      },
    });
  }) as unknown as typeof fetch;
  return state;
}

async function open() {
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
    </QueryClientProvider>,
  );
  const user = userEvent.setup({ document });
  await user.click(
    await screen.findByRole("button", { name: /Chat with BlackArk/ }, SLOW),
  );
  await screen.findByLabelText("Your message", {}, SLOW);
  return { screen, user };
}

test("before the first message it says what goes to BlackArk; a message then shows", async () => {
  const server = serve();
  const { screen, user } = await open();
  expect(
    await screen.findByText(/What goes to BlackArk/, {}, SLOW),
  ).toBeTruthy();
  const box = screen.getByLabelText("Your message") as HTMLTextAreaElement;
  const send = screen.getByRole("button", { name: "Send" });
  expect(send.hasAttribute("disabled")).toBe(true);
  await user.type(box, "The line does not answer{Enter}");
  expect(
    await screen.findByText("The line does not answer", {}, SLOW),
  ).toBeTruthy();
  await waitFor(() => expect(box.value).toBe(""), SLOW);
  expect(server.sent.length).toBe(1);
});

test("a lost answer keeps the words, and sending again is the same message", async () => {
  const server = serve();
  server.lost = 1;
  const { screen, user } = await open();
  const box = screen.getByLabelText("Your message") as HTMLTextAreaElement;
  await user.type(box, "Hello");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert", {}, SLOW)).textContent).toContain(
    "could not be reached",
  );
  expect(box.value).toBe("Hello");
  await user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(box.value).toBe(""), SLOW);
  expect(server.sent.length).toBe(2);
  expect(server.sent[0]).toBe(server.sent[1] as string);
  expect(server.messages.length).toBe(1);
});

test("answers are BlackArk's, and are text, never HTML", async () => {
  serve(
    [
      { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
      {
        id: "m2",
        at: "2026-12-22T08:00:05Z",
        from: "blackark",
        text: "<img src=x onerror=alert(1)>",
      },
      { id: "r3", at: "2026-12-22T08:05:00Z", from: "blackark", text: "Done" },
    ],
    { caseNumber: 12, status: "closed", canWrite: true },
  );
  const { screen } = await open();
  expect(await screen.findAllByText(/^BlackArk ·/, {}, SLOW)).toHaveLength(2);
  expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByText(/This chat is closed/)).toBeTruthy();
});

const AUTOMATIC: Message[] = [
  { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
  {
    id: "a1",
    at: "2026-12-22T08:00:00Z",
    from: "blackark",
    text: "This is an automatic reply.\nThe newest version: https://blackark.uk/get/\nNot ours: https://blackark.uk.example.com/x",
  },
];

test("after the automatic reply, one button asks for a person, once, and leaves the words being written", async () => {
  const server = serve([...AUTOMATIC]);
  server.lost = 1;
  const { screen, user } = await open();
  const box = screen.getByLabelText("Your message") as HTMLTextAreaElement;
  await user.type(box, "It is about");
  const ask = await screen.findByRole(
    "button",
    { name: "Talk to a person" },
    SLOW,
  );
  await user.click(ask);
  await screen.findByRole("alert", {}, SLOW);
  await user.click(ask);
  expect(
    await screen.findByText("I would like to talk to a person.", {}, SLOW),
  ).toBeTruthy();
  expect(server.sent[0]).toBe(server.sent[1] as string);
  expect(server.messages).toHaveLength(3);
  expect(box.value).toBe("It is about");
});

test("only BlackArk's own addresses in its answers are links", async () => {
  serve([
    ...AUTOMATIC,
    {
      id: "m2",
      at: "2026-12-22T08:01:00Z",
      from: "you",
      text: "See https://blackark.uk/mine",
    },
  ]);
  const { screen } = await open();
  await screen.findByText(/This is an automatic reply/, {}, SLOW);
  expect(
    [...document.querySelectorAll("li a")].map((a) => a.getAttribute("href")),
  ).toEqual(["https://blackark.uk/get/"]);
});

test("the automatic reply is not called an answer", async () => {
  serve([...AUTOMATIC]);
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/Write to BlackArk/, {}, SLOW)).toBeTruthy();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), SLOW);
  expect(screen.queryByText(/BlackArk answered/)).toBeNull();
});

test("the row says when BlackArk answered", async () => {
  serve(
    [
      { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
      { id: "r2", at: "2026-12-22T08:05:00Z", from: "blackark", text: "Hello" },
    ],
    { caseNumber: 12 },
  );
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/BlackArk answered/, {}, SLOW)).toBeTruthy();
});

test("it says that a person answers after an automatic reply, asks for no secrets, and names no assistant", async () => {
  serve();
  const { screen } = await open();
  expect(
    screen.getByText(
      /gets an automatic reply\. You can then talk to a person at BlackArk here\..*do not share passwords/,
    ),
  ).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/assistant|\bAI\b|night/i);
});

test("without 24/7 support neither the row nor the home button is there, and no chat is asked for", async () => {
  const server = serve();
  server.on = false;
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
      <LiveChatButton />
    </QueryClientProvider>,
  );
  await waitFor(
    () =>
      expect(
        queryClient.getQueryData<boolean>(["support", "chat-available"]),
      ).toBe(false),
    SLOW,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(server.asked).toBe(0);
});

test("the home button opens the chat, and asks for nothing until then", async () => {
  const server = serve();
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatButton />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole(
    "button",
    { name: "Chat with BlackArk" },
    SLOW,
  );
  expect(server.asked).toBe(0);
  await userEvent.setup({ document }).click(button);
  expect(await screen.findByLabelText("Your message", {}, SLOW)).toBeTruthy();
});

test("the home button says in words what it is", async () => {
  serve();
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatButton />
    </QueryClientProvider>,
  );
  expect((await screen.findByRole("button", {}, SLOW)).textContent).toBe(
    "Chat with BlackArk",
  );
});

test("the home button comes and goes with the chat while the page stays open", async () => {
  // A minute between two looks passes in 60 ms here.
  const real = global.setInterval;
  global.setInterval = ((run: () => void, ms = 0) =>
    real(run, ms / 1000)) as typeof setInterval;
  // The library was loaded before there was a window, so it takes this for a server and asks only once.
  const before = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  try {
    const server = serve();
    server.on = false;
    const screen = render(
      <QueryClientProvider client={queryClient}>
        <LiveChatButton />
      </QueryClientProvider>,
    );
    await waitFor(
      () =>
        expect(
          queryClient.getQueryData<boolean>(["support", "chat-available"]),
        ).toBe(false),
      SLOW,
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    server.on = true;
    await screen.findByRole(
      "button",
      { name: "Chat with BlackArk" },
      { timeout: 1500 },
    );
    server.on = false;
    await waitFor(
      () => expect(screen.queryAllByRole("button")).toHaveLength(0),
      { timeout: 1500 },
    );
  } finally {
    global.setInterval = real;
    environmentManager.setIsServer(() => before);
  }
});

test("an open chat and the words in it stay when the chat closes at BlackArk", async () => {
  const server = serve();
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatButton />
    </QueryClientProvider>,
  );
  const user = userEvent.setup({ document });
  await user.click(await screen.findByRole("button", {}, SLOW));
  await user.type(
    await screen.findByLabelText("Your message", {}, SLOW),
    "My phone line",
  );
  server.on = false;
  await act(() =>
    queryClient.invalidateQueries({ queryKey: ["support", "chat-available"] }),
  );
  await waitFor(
    () =>
      expect(
        screen.queryAllByRole("button", {
          name: "Chat with BlackArk",
          hidden: true,
        }),
      ).toHaveLength(0),
    SLOW,
  );
  expect(
    (screen.getByLabelText("Your message") as HTMLTextAreaElement).value,
  ).toBe("My phone line");
});

test("the case number shows once the chat has its case", async () => {
  serve([{ id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" }], {
    caseNumber: 12,
  });
  const { screen } = await open();
  expect(
    await screen.findByText(
      "Your request number is #12. A person at BlackArk answers you here.",
      {},
      SLOW,
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Talk to a person" })).toBeNull();
});

test("a chat that can only be read shows its answers and says where to write", async () => {
  serve(
    [
      { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
      { id: "r2", at: "2026-12-22T08:05:00Z", from: "blackark", text: "Done" },
    ],
    { canWrite: false },
  );
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
    </QueryClientProvider>,
  );
  await userEvent
    .setup({ document })
    .click(
      await screen.findByRole("button", { name: /Chat with BlackArk/ }, SLOW),
    );
  expect(
    await screen.findByText(/You can read this chat/, {}, SLOW),
  ).toBeTruthy();
  expect(screen.getByText("Done")).toBeTruthy();
  expect(screen.queryByLabelText("Your message")).toBeNull();
});
