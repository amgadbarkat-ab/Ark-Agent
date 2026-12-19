import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render } from "@testing-library/react";
import { queryClient } from "@/query-client";
import { Route } from "@/routes/_authed/settings/phone-approval";

/**
 * Phone approval made real (v0.1.72): once the business's phone line is set up, an administrator
 * switches approval calls on, and they then ring the person's phone through the line. The switch is
 * under Admin, then Phone approval (Amgad's test, 15 Dec 2026, #56; see admin-phone-approval.test).
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterEach(() => queryClient.clear());
// The query client is shared by every test file in the run: give back its defaults.
const originalDefaults = queryClient.getDefaultOptions();
afterAll(() => queryClient.setDefaultOptions(originalDefaults));
afterAll(async () => {
  // Let React finish the work the last test scheduled before the DOM goes away.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await GlobalRegistrator.unregister();
});
const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

function serve(settings: Record<string, unknown> | null) {
  const sent: { method: string; url: string; body: unknown }[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (url === "/api/phone-approval/settings" && method === "GET")
      return settings
        ? Response.json(settings)
        : Response.json(
            { error: "Phone approval is not offered here." },
            { status: 404 },
          );
    if (url === "/api/phone-approval/switch")
      return Response.json({ on: true });
    if (url === "/api/agents") return Response.json({ agents: [] });
    return Response.json({ error: "no" }, { status: 404 });
  }) as unknown as typeof fetch;
  return sent;
}

async function page() {
  const Page = Route.options.component as () => React.JSX.Element;
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

const base = { phone: null, hasPin: false, agentIds: [] };

test("while it is off, an administrator is sent to the switch under Admin, and there is no second switch here (#56)", async () => {
  serve({ ...base, provider: "off", canSwitch: true, administrators: [] });
  const screen = await page();
  await screen.findByText(
    "Phone approval is off. Turn it on under Admin, then Phone approval.",
  );
  const where = screen
    .getByText("Open Admin, then Phone approval")
    .closest("a");
  expect(where?.getAttribute("href")).toBe("/admin/phone-approval");
  expect(screen.queryByRole("switch")).toBeNull();
});

test("while it is off, anyone else is told who can turn it on (#56)", async () => {
  serve({
    ...base,
    provider: "off",
    canSwitch: false,
    administrators: ["Maria Papadopoulou"],
  });
  const screen = await page();
  await screen.findByText(
    "Phone approval is off. Maria Papadopoulou can turn it on, under Admin, then Phone approval.",
  );
  expect(screen.queryByText("Open Admin, then Phone approval")).toBeNull();
});

test("where it is not offered, it says what it needs, not a switch that does not exist (#56)", async () => {
  serve(null);
  const screen = await page();
  await screen.findByText(
    "Phone approval rings through the business's phone line, a paid add-on. An administrator buys phone answering under Settings, then Connect your Data, then turns phone approval on under Admin, then Phone approval.",
  );
  expect(screen.container.textContent).not.toContain(
    "An administrator turns it on.",
  );
});

test("once on, it says calls ring the person's own phone, and nobody else sees the switch", async () => {
  serve({
    ...base,
    provider: "phone-line",
    canSwitch: false,
    administrators: [],
  });
  const screen = await page();
  await screen.findByText(
    "Calls ring your phone through the business's phone line, and are paid from the phone balance.",
  );
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.container.textContent).not.toContain(
    "Calls ring inside ArkAgent",
  );
});
