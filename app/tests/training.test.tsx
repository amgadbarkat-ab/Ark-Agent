import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { TrainingForm } from "@/components/training/training-form";
import { TrainingPreview } from "@/components/training/training-preview";
import { TrainingRequests } from "@/components/training/training-requests";
import { TrainingSection } from "@/components/training/training-section";
import type { TrainingRequest } from "@/lib/training/queries";
import { queryClient } from "@/query-client";

/** "Train your agents": the price, what is read before paying, the agreement, and cancelling. */

beforeAll(() => GlobalRegistrator.register());
const originalFetch = global.fetch;
const originalOpen = globalThis.window?.open;
afterEach(() => {
  cleanup();
  queryClient.clear();
  global.fetch = originalFetch;
  window.open = originalOpen;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});
const SLOW = { timeout: 5000 };
const TIERS = [
  { key: "one", upTo: 1, monthlyCents: 1500 },
  { key: "five", upTo: 5, monthlyCents: 2500 },
  { key: "ten", upTo: 10, monthlyCents: 5000 },
  { key: "twenty", upTo: 20, monthlyCents: 10000 },
];
const ID = "11111111-2222-4333-8444-555555555555";
const request = (more: Partial<TrainingRequest> = {}): TrainingRequest => ({
  id: ID,
  status: "prepared",
  agents: ["Front Desk"],
  goal: "Answer faster",
  months: 3,
  includeChats: false,
  bytes: 100,
  createdAt: "2026-12-22T10:00:00Z",
  sentAt: null,
  order: null,
  ...more,
});
const agent = (id: string, name: string, more = {}) => ({
  id,
  name,
  title: "Reception",
  canManage: true,
  systemOwned: false,
  mine: true,
  ...more,
});

type Call = { method: string; path: string; body: unknown };
function serve(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const answer = answers[`${method} ${path.split("?")[0]}`];
    return answer === undefined
      ? new Response("{}", { status: 403 })
      : Response.json(answer);
  }) as unknown as typeof fetch;
  return calls;
}
function show(part: ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => part }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

test("the price follows the number chosen, and nothing goes before it is read", async () => {
  const calls = serve({
    "GET /api/agents": {
      agents: [
        agent("a1", "Front Desk"),
        agent("a2", "Writer", { mine: false }),
        agent("a3", "Built in", { systemOwned: true, canManage: false }),
      ],
    },
    "POST /api/training/requests": { prepared: { request: request() } },
  });
  const opened: string[] = [];
  const screen = show(
    <TrainingForm onPrepared={(id) => opened.push(id)} tiers={TIERS} />,
  );
  const user = userEvent.setup({ document });
  const see = async () =>
    (await screen.findByRole(
      "button",
      { name: "See what will be sent" },
      SLOW,
    )) as HTMLButtonElement;
  await user.click(
    await screen.findByRole("checkbox", { name: "Front Desk" }, SLOW),
  );
  expect(document.body.textContent).toContain("1 chosen: €15.00 a month");
  await user.click(screen.getByRole("checkbox", { name: "Writer" }));
  expect(document.body.textContent).toContain("2 chosen: €25.00 a month");
  expect(document.body.textContent).toContain("A colleague's");
  expect(screen.queryByRole("checkbox", { name: "Built in" })).toBeNull();
  // A goal is needed.
  expect((await see()).disabled).toBe(true);
  await user.type(screen.getByLabelText("The goal"), "Answer faster");
  await user.click(await see());
  await waitFor(() => expect(opened).toEqual([ID]), SLOW);
  expect(calls.find((one) => one.method === "POST")?.body).toEqual({
    agentIds: ["a1", "a2"],
    goal: "Answer faster",
    context: "",
    months: 3,
    includeChats: false,
  });
});

test("everything that would go is there to read; paying needs the agreement", async () => {
  const calls = serve({
    [`GET /api/training/requests/${ID}/text`]: {
      format: 1,
      goal: "Call me on [phone]",
      context: "",
      months: 3,
      conversationsLeftOut: 2,
      agents: [
        {
          name: "Front Desk",
          title: "Reception",
          instructions: "Answer politely, or write to [email].",
          skills: [],
          tools: ["Calendar: find_slot"],
          memories: ["Mr Pappas prefers mornings."],
          conversations: [
            [
              { who: "person", text: "Good morning" },
              { who: "employee", text: "Good morning, Maria" },
            ],
          ],
        },
      ],
    },
    [`POST /api/training/requests/${ID}/order`]: {
      order: { buyUrl: "https://blackark.uk/checkin/buy/?x" },
    },
  });
  const pages: string[] = [];
  window.open = ((address: string) => {
    pages.push(address);
    return null;
  }) as typeof window.open;
  let closed = 0;
  const screen = show(
    <TrainingPreview
      agents={1}
      onClose={() => {
        closed += 1;
      }}
      requestId={ID}
      tiers={TIERS}
    />,
  );
  const pay = (await screen.findByRole(
    "button",
    { name: "Agree and go to payment" },
    SLOW,
  )) as HTMLButtonElement;
  const text = document.body.textContent ?? "";
  for (const part of [
    "Call me on [phone]",
    "Answer politely, or write to [email].",
    "Calendar: find_slot",
    "Mr Pappas prefers mornings.",
    "You: Good morning",
    "Front Desk: Good morning, Maria",
    "2 personal details were covered",
    "The 2 oldest chats did not fit",
    "€15.00 a month",
  ])
    expect(text).toContain(part);
  expect(pay.disabled).toBe(true);
  const user = userEvent.setup({ document });
  await user.click(screen.getByRole("checkbox"));
  await user.click(pay);
  await waitFor(
    () => expect(pages).toEqual(["https://blackark.uk/checkin/buy/?x"]),
    SLOW,
  );
  expect(closed).toBe(1);
  expect(calls.at(1)?.body).toEqual({ agree: true });
});

test("a running one is cancelled only after being asked again", async () => {
  const calls = serve({
    [`POST /api/training/requests/${ID}/cancel`]: { cancelled: true },
  });
  const screen = show(
    <TrainingRequests
      onOpen={() => undefined}
      requests={[
        request({
          status: "sent",
          order: {
            agents: 1,
            status: "active",
            orderedAt: "2026-12-22T10:00:00Z",
            paidUntil: "2027-01-22T10:00:00Z",
          },
        }),
      ]}
    />,
  );
  const user = userEvent.setup({ document });
  await user.click(
    await screen.findByRole("button", { name: "Cancel training" }, SLOW),
  );
  expect(calls).toEqual([]);
  const dialog = await screen.findByRole("dialog", {}, SLOW);
  expect(dialog.textContent).toContain("Nothing more is charged");
  await user.click(
    [...dialog.querySelectorAll("button")].find(
      (one) => one.textContent === "Cancel training",
    ) as HTMLButtonElement,
  );
  await waitFor(
    () => expect(calls[0]?.path).toBe(`/api/training/requests/${ID}/cancel`),
    SLOW,
  );
});

test("the Digital Team page shows it only where BlackArk offers it", async () => {
  serve({});
  const refused = show(<TrainingSection />);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(refused.queryByText("Train your agents")).toBeNull();
  cleanup();
  queryClient.clear();
  serve({
    "GET /api/training": {
      training: { available: true, tiers: TIERS, requests: [], error: null },
    },
  });
  const offered = show(<TrainingSection />);
  const row = await offered.findByRole("link", {}, SLOW);
  expect(row.getAttribute("href")).toBe("/training");
});
