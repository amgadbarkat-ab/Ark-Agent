import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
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
import { act, cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SupportNewsMark } from "@/components/settings/support-news";
import { SupportNotice } from "@/components/settings/support-notice";
import { setLanguage } from "@/lib/i18n";
import type { SupportNews } from "@/lib/support/queries";
import { supportKeys } from "@/lib/support/queries";
import { queryClient } from "@/query-client";
import { Route as HelpRoute } from "@/routes/_authed/settings/help";

/** BlackArk answered (Amgad, 28 Dec 2026): said on any screen, for a case and for the live chat, until read. */

/** What is on screen, which only a real browser knows: everything, unless a test says otherwise. */
let inView = true;
const watching = new Set<() => void>();
class Screen {
  constructor(private readonly tell: IntersectionObserverCallback) {}
  private readonly look = () =>
    this.tell(
      [{ isIntersecting: inView } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  observe() {
    watching.add(this.look);
    this.look();
  }
  disconnect() {
    watching.delete(this.look);
  }
}

beforeAll(() => {
  GlobalRegistrator.register();
  globalThis.IntersectionObserver =
    Screen as unknown as typeof IntersectionObserver;
});
const originalFetch = global.fetch;
afterEach(() => {
  cleanup();
  queryClient.clear();
  inView = true;
  global.fetch = originalFetch;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});
const SLOW = { timeout: 5000 };
const AT = "2026-12-28T15:26:00.000Z";
const LATER = "2026-12-28T16:00:00.000Z";

/** The app server, which forgets news once it is marked as read, as the real one does. */
function serve(first: SupportNews | null) {
  const state = { news: first, seen: [] as unknown[], shown: AT };
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/support/news"))
      return state.news
        ? Response.json({ news: state.news })
        : new Response(null, { status: 404 });
    if (url.endsWith("/api/support/seen")) {
      const body = JSON.parse(String(init?.body));
      state.seen.push(body);
      if (state.news)
        state.news =
          body.case === "chat"
            ? { ...state.news, chat: null }
            : {
                ...state.news,
                cases: state.news.cases.filter(
                  (one) => one.case !== body.case || one.at > body.at,
                ),
              };
      return Response.json({ ok: true });
    }
    if (url.endsWith("/api/support/replies"))
      return Response.json({
        available: true,
        cases: [
          {
            case: 9,
            status: "waiting",
            replies: [
              {
                at: state.shown,
                language: "en",
                text: "Try it now.",
                english: null,
              },
            ],
          },
        ],
      });
    if (url.includes("/api/support/chat?"))
      return Response.json({
        chat: {
          status: "open",
          caseNumber: 12,
          canWrite: true,
          messages: [
            { id: "m1", at: AT, from: "you", text: "Hello" },
            { id: "r1", at: AT, from: "blackark", text: "Good evening." },
          ],
        },
      });
    if (url.endsWith("/api/support"))
      return Response.json({
        available: true,
        requests: [
          {
            id: "11111111-2222-4333-8444-555555555555",
            subject: "test28Dec",
            status: "sent",
            caseNumber: 9,
            createdAt: AT,
            sentAt: AT,
            lastError: null,
            payload: {},
          },
        ],
      });
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  return state;
}

function open(at = "/") {
  const root = createRootRoute({
    component: () => (
      <>
        <nav>
          <SupportNewsMark />
        </nav>
        <Outlet />
        <SupportNotice />
      </>
    ),
  });
  const page = (path: string, component: () => unknown) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: component as never,
    });
  const router = createRouter({
    routeTree: root.addChildren([
      page("/", () => <p>Home</p>),
      page("/activate", () => <p>Activate</p>),
      page("/settings/help", HelpRoute.options.component as never),
    ]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return { screen, router, user: userEvent.setup({ document }) };
}
const lookAgain = () =>
  queryClient.invalidateQueries({ queryKey: supportKeys.news });

const oneCase: SupportNews = {
  cases: [{ case: 9, subject: "test28Dec", at: AT }],
  chat: null,
};

test("a reply to a case is said on another screen, leads to it, and is over once it was on screen", async () => {
  const server = serve(oneCase);
  const { screen, user } = open();
  expect(
    await screen.findByText("BlackArk replied to you", {}, SLOW),
  ).toBeTruthy();
  expect(screen.getByText("Case #9: test28Dec")).toBeTruthy();
  expect(screen.getByText("1 new answer from BlackArk")).toBeTruthy();
  // The words of the answer are for Help & support, not for whoever passes the screen.
  expect(screen.queryByText("Try it now.")).toBeNull();
  await user.click(screen.getByText("Read the answer"));
  expect(await screen.findByText("Try it now.", {}, SLOW)).toBeTruthy();
  expect(await screen.findByText("New answer", {}, SLOW)).toBeTruthy();
  await waitFor(
    () => expect(screen.queryByText("1 new answer from BlackArk")).toBeNull(),
    SLOW,
  );
  expect(server.seen).toEqual([{ case: 9, at: AT }]);
  expect(screen.queryByText("BlackArk replied to you")).toBeNull();
  // Which one it was stays visible while the page is open.
  expect(screen.getByText("New answer")).toBeTruthy();
});

test("put away, it stays away until the next answer; the mark stays until it is read", async () => {
  const server = serve(oneCase);
  const { screen, user } = open();
  await user.click(
    await screen.findByRole("button", { name: "Hide this notice" }, SLOW),
  );
  expect(screen.queryByText("BlackArk replied to you")).toBeNull();
  expect(screen.getByText("1 new answer from BlackArk")).toBeTruthy();
  await lookAgain();
  expect(screen.queryByText("BlackArk replied to you")).toBeNull();
  server.news = {
    cases: [{ case: 9, subject: "test28Dec", at: LATER }],
    chat: null,
  };
  await lookAgain();
  expect(
    await screen.findByText("BlackArk replied to you", {}, SLOW),
  ).toBeTruthy();
  expect(server.seen).toEqual([]);
});

test("Help & support is open when a new answer comes: the page brings it, then it counts as read", async () => {
  const server = serve({ cases: [], chat: null });
  const { screen } = open("/settings/help");
  expect(await screen.findByText("Try it now.", {}, SLOW)).toBeTruthy();
  expect(server.seen).toEqual([]);
  server.shown = LATER;
  server.news = {
    cases: [{ case: 9, subject: "test28Dec", at: LATER }],
    chat: null,
  };
  await lookAgain();
  await waitFor(
    () => expect(server.seen).toEqual([{ case: 9, at: LATER }]),
    SLOW,
  );
  expect(screen.queryByText("BlackArk replied to you")).toBeNull();
});

test("an answer further down the page is new until the person gets to it", async () => {
  inView = false;
  const server = serve(oneCase);
  const { screen, router } = open();
  const read = await screen.findByText("Read the answer", {}, SLOW);
  // Straight to that case, not to the top of the page.
  expect(read.getAttribute("href")).toBe("/settings/help#case-9");
  await act(() => router.navigate({ to: "/settings/help" }));
  expect(await screen.findByText("Try it now.", {}, SLOW)).toBeTruthy();
  expect(screen.getByText("New answer")).toBeTruthy();
  expect(screen.getByText("1 new answer from BlackArk")).toBeTruthy();
  expect(server.seen).toEqual([]);
  inView = true;
  act(() => {
    for (const look of watching) look();
  });
  await waitFor(() => expect(server.seen).toEqual([{ case: 9, at: AT }]), SLOW);
});

test("an answer in the live chat opens the chat from any screen, and is then read", async () => {
  const server = serve({ cases: [], chat: { at: AT } });
  const { screen, user } = open();
  expect(
    await screen.findByText("BlackArk replied in the chat", {}, SLOW),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Open the chat" }));
  expect(await screen.findByText("Good evening.", {}, SLOW)).toBeTruthy();
  await waitFor(
    () => expect(server.seen).toEqual([{ case: "chat", at: AT }]),
    SLOW,
  );
  // Reading it does not take the chat away.
  await waitFor(() => expect(server.news?.chat).toBeNull(), SLOW);
  expect(screen.getByText("Good evening.")).toBeTruthy();
});

test("the notices are in English only, also in an app set to Greek", async () => {
  setLanguage("el");
  try {
    const server = serve({ ...oneCase, chat: { at: AT } });
    const { screen, user } = open();
    expect(
      await screen.findByText("BlackArk replied to you", {}, SLOW),
    ).toBeTruthy();
    expect(screen.getByText("Case #9: test28Dec")).toBeTruthy();
    expect(screen.getByText("BlackArk replied in the chat")).toBeTruthy();
    expect(
      screen.getByText("Your answer is in the chat with BlackArk."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open the chat" })).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Hide this notice" }),
    ).toHaveLength(2);
    expect(screen.getByText("2 new answers from BlackArk")).toBeTruthy();
    const notices = screen.getByRole("status");
    expect(notices.textContent).not.toMatch(/[\u0370-\u03ff]/);
    await user.click(screen.getByText("Read the answer"));
    expect(await screen.findByText("New answer", {}, SLOW)).toBeTruthy();
    // The rest of the page keeps the person's language.
    expect(screen.getByText("Υπόθεση #9 · Η BlackArk απάντησε")).toBeTruthy();
    await waitFor(() => expect(server.seen).toHaveLength(1), SLOW);
  } finally {
    setLanguage("en");
  }
});

test("nothing before the app opens, and nothing from a server that does not say", async () => {
  serve(oneCase);
  const before = open("/activate");
  expect(
    await before.screen.findByText("1 new answer from BlackArk", {}, SLOW),
  ).toBeTruthy();
  expect(before.screen.queryByText("BlackArk replied to you")).toBeNull();
  cleanup();
  queryClient.clear();
  serve(null);
  const older = open();
  expect(await older.screen.findByText("Home", {}, SLOW)).toBeTruthy();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), SLOW);
  expect(older.screen.queryByRole("button")).toBeNull();
});
