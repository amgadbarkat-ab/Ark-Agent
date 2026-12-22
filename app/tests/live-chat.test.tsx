import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LiveChatRow } from "@/components/settings/live-chat";
import { queryClient } from "@/query-client";

/** Chat with BlackArk (Amgad, 19 Dec 2026): write, see the answer, never lose or double a message. */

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
  const state = { messages, lost: 0, sent: [] as string[] };
  const taken = new Set<string>();
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes("/api/support/chat"))
      return new Response(null, { status: 404 });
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
        open: true,
        assistant: false,
        status: state.messages.length ? "open" : "none",
        caseNumber: null,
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
  await user.click(screen.getByRole("button", { name: /Chat with BlackArk/ }));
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

test("answers say whether the assistant or BlackArk wrote them, and are text, never HTML", async () => {
  serve(
    [
      { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
      {
        id: "m2",
        at: "2026-12-22T08:00:05Z",
        from: "assistant",
        text: "<img src=x onerror=alert(1)>",
      },
      { id: "r3", at: "2026-12-22T08:05:00Z", from: "blackark", text: "Done" },
    ],
    { caseNumber: 12, status: "closed", open: false },
  );
  const { screen } = await open();
  expect(
    await screen.findByText(/BlackArk's automated assistant ·/, {}, SLOW),
  ).toBeTruthy();
  expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByText(/This is now case #12/)).toBeTruthy();
  expect(screen.getByText(/BlackArk closed this chat/)).toBeTruthy();
  expect(screen.getByText(/Monday to Friday, 09:00 to 18:00/)).toBeTruthy();
});

test("the row says when BlackArk answered", async () => {
  serve([
    { id: "m1", at: "2026-12-22T08:00:00Z", from: "you", text: "Hi" },
    { id: "m2", at: "2026-12-22T08:05:00Z", from: "blackark", text: "Hello" },
  ]);
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <LiveChatRow />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/BlackArk answered/, {}, SLOW)).toBeTruthy();
});

test("the automated assistant is named only when it may answer", async () => {
  serve();
  const first = await open();
  expect(first.screen.getByText(/^BlackArk answers here/)).toBeTruthy();
  expect(first.screen.queryByText(/automated/)).toBeNull();
  cleanup();
  queryClient.clear();
  serve([], { assistant: true });
  const { screen } = await open();
  expect(
    await screen.findByText(/automated assistant or a person/, {}, SLOW),
  ).toBeTruthy();
});
