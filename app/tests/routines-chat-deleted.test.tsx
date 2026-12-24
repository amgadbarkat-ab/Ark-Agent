import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render } from "@testing-library/react";
import { RoutinesList } from "@/components/routines/routines-list";
import { setLanguage } from "@/lib/i18n";

/** A routine whose chat was deleted cannot run. It says so, and never shows a next time. */

beforeAll(() => GlobalRegistrator.register({ url: "http://localhost:3010" }));
const originalFetch = globalThis.fetch;
afterEach(() => {
  setLanguage("en");
  cleanup();
  globalThis.fetch = originalFetch;
});
afterAll(() => GlobalRegistrator.unregister());

function draw(gone: boolean) {
  const routine = {
    id: "routine_1",
    agentId: "ana",
    schedule: "Every day at 08:00",
    timezone: "Europe/Athens",
    instruction: "Prepare the morning sales report.",
    channel: { id: "ch-1", name: "Ana", gone },
    enabled: true,
    nextRunAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    lastRun: {
      status: gone ? "skipped" : "succeeded",
      at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    },
  };
  globalThis.fetch = Object.assign(
    async () =>
      Response.json({
        routines: [routine],
        sweep: { lastSweptAt: new Date().toISOString(), working: true },
      }),
    { preconnect: originalFetch.preconnect },
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <RoutinesList /> }),
    history: createMemoryHistory({ initialEntries: ["/routines"] }),
  });
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

test("says it cannot run and why, and shows no next time", async () => {
  const view = draw(true);
  expect(
    await view.findByText(
      /^This routine cannot run, because its chat was deleted\./,
    ),
  ).toBeTruthy();
  expect(view.getByText("Cannot run")).toBeTruthy();
  expect(view.queryByText(/^Next /)).toBeNull();
});

test("says it in Greek", async () => {
  setLanguage("el");
  const view = draw(true);
  expect(
    await view.findByText(/^Αυτή η ρουτίνα δεν μπορεί να εκτελεστεί, επειδή/),
  ).toBeTruthy();
  expect(view.getByText("Δεν μπορεί να εκτελεστεί")).toBeTruthy();
  expect(view.getByText(/^Δεν εκτελέστηκε /)).toBeTruthy();
});

test("a routine with its chat shows its next time and no warning", async () => {
  const view = draw(false);
  expect(await view.findByText(/^Next /)).toBeTruthy();
  expect(view.queryByText("Cannot run")).toBeNull();
});
