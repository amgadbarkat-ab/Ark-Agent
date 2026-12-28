import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhoneLineSection } from "@/components/settings/phone-line-section";
import { setLanguage } from "@/lib/i18n";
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

function serve(
  line: Record<string, unknown> = reception,
  calls: Record<string, unknown>[] = [],
) {
  const sent: { method: string; url: string; body: unknown }[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (url === "/api/phone-line" && method === "GET")
      return Response.json({
        allowed: true,
        line,
        lines: [line],
        features: { outgoingCalls: false, approvalCalls: false },
      });
    if (url === "/api/phone-line/features" && method === "PUT")
      return Response.json({
        features: { outgoingCalls: true, approvalCalls: false },
      });
    if (url === "/api/phone-line/calls") return Response.json({ calls });
    if (url === "/api/phone-line/numbers")
      return Response.json({
        available: true,
        monthlyCents: 500,
        buyUrl: "https://blackark.uk/checkin/buy/?customer=demo-shop&number=1",
        numbers: [
          {
            id: "0123456789abcdef",
            status: "ready",
            number: "+302100000099",
            orderedAt: "2026-12-04T10:00:00Z",
            readyAt: "2026-12-05T09:00:00Z",
            lineId: null,
            elsewhere: false,
          },
        ],
        error: null,
      });
    if (url === "/api/phone-line/numbers/0123456789abcdef/set-up")
      return Response.json({ line: { ...reception, id: "line-0000abcd" } });
    if (url === "/api/agents") return Response.json({ agents: employees });
    if (url === "/api/phone-line/lines/line" && method === "PUT")
      return Response.json({ line: { ...reception, ...(body as object) } });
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

const call = {
  id: "c1",
  lineId: "line",
  agentId: "a1",
  fromNumber: "+306912345678",
  direction: "incoming",
  startedAt: "2027-01-12T10:00:00.000Z",
  durationSeconds: 125,
  outcome: "answered",
  summary: "",
  callback: null,
};

test("each call shows how long it was and what it cost; one never charged shows no cost", async () => {
  serve(reception, [
    { ...call, chargedMinutes: 3, costMils: 387 },
    {
      ...call,
      id: "c2",
      fromNumber: "+306912345679",
      durationSeconds: 45,
      chargedMinutes: null,
      costMils: null,
    },
    // A server from before v0.1.83 sends neither.
    { ...call, id: "c3", fromNumber: "+306912345680" },
  ]);
  const screen = renderSection();
  const list = await screen.findByRole("list", { name: "Calls" }, SLOW);
  const [charged, free, old] = within(list).getAllByRole("listitem");
  expect(charged?.textContent).toContain("2 min 5 s · €0.387");
  expect(free?.textContent).toContain("45 s");
  expect(free?.textContent).not.toContain("€");
  expect(old?.textContent).not.toContain("€");
  expect(
    screen.getByText(
      "Each call is charged by the started minute. Prices are excl. VAT.",
    ),
  ).toBeTruthy();
});

test("in Greek, a call's date, length and cost are written the Greek way", async () => {
  setLanguage("el");
  try {
    serve(reception, [{ ...call, chargedMinutes: 3, costMils: 387 }]);
    const screen = renderSection();
    const list = await screen.findByRole("list", { name: "Κλήσεις" }, SLOW);
    const text = within(list).getByRole("listitem").textContent ?? "";
    expect(text).toContain("12/1/2027");
    expect(text).toContain("2 λ. 5 δ. · 0,387");
  } finally {
    setLanguage("en");
  }
});

test("a line no phone balance pays for says so, and only when BlackArk said it", async () => {
  const sentence =
    "No phone balance pays for this number, so there is no balance, cost or top-up to show here.";
  serve({ ...reception, unbilled: true });
  const screen = renderSection();
  expect(await screen.findByText(sentence, undefined, SLOW)).toBeTruthy();
  screen.unmount();
  queryClient.clear();
  serve(reception);
  const other = renderSection();
  await other.findByRole("group", { name: "Reception" }, SLOW);
  expect(other.queryByText(sentence)).toBeNull();
});

test("a further number is added with its token and the employees ticked for it", async () => {
  const sent = serve();
  const user = userEvent.setup({ document });
  const screen = renderSection();
  await user.click(
    await screen.findByRole(
      "button",
      { name: "Add a number with a line token" },
      SLOW,
    ),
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

test("a number bought in the app is set up with the employees ticked, and no token is asked for", async () => {
  const sent = serve();
  const user = userEvent.setup({ document });
  const screen = renderSection();
  expect(
    await screen.findByText(
      "€5 a month per number, excl. VAT, paid on BlackArk's page. Calls use the same phone balance.",
      {},
      SLOW,
    ),
  ).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Set it up" }));
  const form = await screen.findByRole("form", { name: "+302100000099" }, SLOW);
  expect(within(form).queryByLabelText("Line token")).toBeNull();
  await user.click(within(form).getByLabelText("Maria"));
  await user.type(within(form).getByLabelText("Greeting"), "Αποτελέσματα.");
  await user.click(within(form).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(
      sent.some(
        (one) =>
          one.method === "POST" &&
          one.url === "/api/phone-line/numbers/0123456789abcdef/set-up",
      ),
    ).toBe(true),
  );
  const posted = sent.find((one) => one.url.endsWith("/set-up"))?.body;
  expect(posted).toMatchObject({ agentIds: ["a3"], greeting: "Αποτελέσματα." });
  expect(posted).not.toHaveProperty("lineToken");
}, 15_000);

test("an administrator allows outgoing calls (v0.1.72): off by default, each call still approved", async () => {
  const sent = serve();
  const user = userEvent.setup({ document });
  const screen = renderSection();
  const toggle = await screen.findByRole(
    "switch",
    { name: "Allow outgoing calls" },
    SLOW,
  );
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(
    screen.getByText(
      "Digital employees may phone Greek landlines and mobiles for the business. Each call is placed only after the person it is for approves it, and is paid from the phone balance.",
    ),
  ).toBeTruthy();
  await user.click(toggle);
  await waitFor(() =>
    expect(
      sent.some(
        (entry) =>
          entry.method === "PUT" &&
          entry.url === "/api/phone-line/features" &&
          JSON.stringify(entry.body) ===
            JSON.stringify({ outgoingCalls: true }),
      ),
    ).toBe(true),
  );
});

test("an administrator writes the centre information and an after-hours greeting (v0.1.74), and both are sent with the line", async () => {
  const sent = serve();
  const user = userEvent.setup({ document });
  const screen = renderSection();
  const card = await screen.findByRole("group", { name: "Reception" }, SLOW);
  await user.click(within(card).getByRole("button", { name: "Change" }));
  const form = await within(card).findByRole(
    "form",
    { name: "Reception" },
    SLOW,
  );
  const info = within(form).getByLabelText("Centre information");
  expect(info.getAttribute("maxlength")).toBe("4000");
  expect(
    within(form).getByText(/0 of 4,000 characters\./, { exact: false }),
  ).toBeTruthy();
  await user.type(info, "Ωράριο: 07:30–14:00.");
  expect(
    within(form).getByText(/20 of 4,000 characters\./, { exact: false }),
  ).toBeTruthy();
  await user.type(
    within(form).getByLabelText("After-hours greeting"),
    "Είμαστε κλειστά.",
  );
  await user.click(within(form).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(
      sent.some(
        (one) =>
          one.method === "PUT" && one.url === "/api/phone-line/lines/line",
      ),
    ).toBe(true),
  );
  expect(
    sent.find(
      (one) => one.method === "PUT" && one.url === "/api/phone-line/lines/line",
    )?.body,
  ).toMatchObject({
    centreInfo: "Ωράριο: 07:30–14:00.",
    afterHoursGreeting: "Είμαστε κλειστά.",
    greeting: "Καλημέρα σας.",
  });
}, 15_000);
