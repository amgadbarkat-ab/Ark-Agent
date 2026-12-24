import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { AgentUsageSection } from "@/components/agents/agent-usage-section";
import { setLanguage } from "@/lib/i18n";

/** How much an employee has worked, as its own page shows it, in both languages. */

beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  cleanup();
  setLanguage("en");
  globalThis.fetch = originalFetch;
});
afterAll(() => GlobalRegistrator.unregister());

const originalFetch = globalThis.fetch;
const asked: string[] = [];

function draw(answer: () => Response) {
  asked.length = 0;
  globalThis.fetch = Object.assign(
    async (path: Parameters<typeof fetch>[0]) => {
      asked.push(String(path));
      return answer();
    },
    { preconnect: originalFetch.preconnect },
  );
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AgentUsageSection agentId="sales" />
    </QueryClientProvider>,
  );
}

const usage = (week: [number, number], month: [number, number]) => () =>
  Response.json({
    usage: {
      week: { runs: week[0], workingSeconds: week[1] },
      month: { runs: month[0], workingSeconds: month[1] },
    },
  });

test("shows the runs and the time, for this week and this month", async () => {
  const view = draw(usage([1, 40 * 60], [31, 2 * 3600 + 5 * 60]));
  expect(await view.findByText("1 run · 40 min")).toBeTruthy();
  expect(view.getByText("31 runs · 2 h 5 min")).toBeTruthy();
  // The person's own time zone decides when their week began.
  expect(asked[0]).toStartWith("/api/agents/sales/usage?tz=");
});

test("an employee that has not worked, and one that barely has", async () => {
  const view = draw(usage([0, 0], [2, 12]));
  expect(await view.findByText("None yet")).toBeTruthy();
  expect(view.getByText("2 runs · less than 1 min")).toBeTruthy();
});

test("in Greek", async () => {
  setLanguage("el");
  const view = draw(usage([3, 120], [3, 120]));
  expect((await view.findAllByText("3 εκτελέσεις · 2 λ.")).length).toBe(2);
  expect(view.getByText("Εργασία αυτή την εβδομάδα")).toBeTruthy();
});

test("a refusal shows no figures", async () => {
  const view = draw(() =>
    Response.json({ error: "Agent not found." }, { status: 404 }),
  );
  expect(
    await view.findByText(
      "Could not load how much this digital employee worked.",
    ),
  ).toBeTruthy();
  expect(view.queryByText("Work this week")).toBeNull();
});
