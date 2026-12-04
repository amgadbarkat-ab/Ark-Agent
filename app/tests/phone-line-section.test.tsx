import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhoneLineSection } from "@/components/settings/phone-line-section";
import { queryClient } from "@/query-client";

/**
 * A call centre on the phone lines (Amgad, 4 Dec 2026, for Eurodiagnosi): each number shows who
 * answers it, a number can be answered by several digital employees, and a further number is added
 * with the token BlackArk gave for it.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterEach(() => queryClient.clear());
const originalDefaults = queryClient.getDefaultOptions();
afterAll(() => queryClient.setDefaultOptions(originalDefaults));
afterAll(() => GlobalRegistrator.unregister());
const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const SLOW = { timeout: 5000 };

const reception = {
  id: "line",
  name: "Reception",
  relayUrl: "https://blackark-phone.blackark.workers.dev",
  agentId: "a1",
  agentIds: ["a1", "a2"],
  speechModel: "gpt-realtime",
  voice: "marin",
  greeting: "Καλημέρα σας.",
  hours: null,
  enabled: true,
  status: "connected",
  problem: null,
  balance: null,
};

const employees = [
  { id: "a1", name: "Anna" },
  { id: "a2", name: "Petros" },
  { id: "a3", name: "Maria" },
];

function serve() {
  const sent: { method: string; url: string; body: unknown }[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (url === "/api/phone-line" && method === "GET")
      return Response.json({
        allowed: true,
        line: reception,
        lines: [reception],
      });
    if (url === "/api/phone-line/calls") return Response.json({ calls: [] });
    if (url === "/api/agents") return Response.json({ agents: employees });
    if (url === "/api/phone-line/lines" && method === "POST")
      return Response.json({ line: { ...reception, id: "line-0000abcd" } });
    return Response.json({ error: "no" }, { status: 404 });
  }) as unknown as typeof fetch;
  return sent;
}

function renderSection() {
  queryClient.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PhoneLineSection />
    </QueryClientProvider>,
  );
}

test("each number shows its name and everyone who answers it", async () => {
  serve();
  const screen = renderSection();
  const card = await screen.findByRole("group", { name: "Reception" }, SLOW);
  await waitFor(() =>
    expect(within(card).getByText("Answered by Anna, Petros")).toBeTruthy(),
  );
});

test("a further number is added with its token and the employees ticked for it", async () => {
  const sent = serve();
  const user = userEvent.setup({ document });
  const screen = renderSection();
  await user.click(
    await screen.findByRole("button", { name: "Add another number" }, SLOW),
  );
  const form = await screen.findByRole("form", { name: "New number" }, SLOW);
  await user.type(
    within(form).getByLabelText("Name of this number"),
    "Results",
  );
  await user.type(
    within(form).getByLabelText("Line token"),
    "line-token-for-the-second-number-002",
  );
  await user.click(within(form).getByLabelText("Petros"));
  await user.click(within(form).getByLabelText("Maria"));
  await user.type(within(form).getByLabelText("Greeting"), "Αποτελέσματα.");
  await user.click(within(form).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(
      sent.some(
        (one) => one.method === "POST" && one.url === "/api/phone-line/lines",
      ),
    ).toBe(true),
  );
  const posted = sent.find(
    (one) => one.method === "POST" && one.url === "/api/phone-line/lines",
  )?.body as Record<string, unknown>;
  expect(posted).toMatchObject({
    name: "Results",
    lineToken: "line-token-for-the-second-number-002",
    agentId: "a2",
    agentIds: ["a2", "a3"],
    greeting: "Αποτελέσματα.",
  });
  // No speech key typed: the business's key is kept from its first number.
  expect(posted).not.toHaveProperty("speechKey");
});
