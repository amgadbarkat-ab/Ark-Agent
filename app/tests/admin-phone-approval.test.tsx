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
import { queryClient } from "@/query-client";
import { Route } from "@/routes/_authed/admin/phone-approval";

/**
 * Amgad's test, 15 Dec 2026 (#56): "Phone approval is off… An administrator turns it on", and the
 * administrator found no switch. The switch is under Admin, then Phone approval: it works once the
 * phone line is set up, and before that it says what it needs.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterEach(() => queryClient.clear());
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await GlobalRegistrator.unregister();
});
const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

function serve(state: { on: boolean; ready: boolean }) {
  const sent: { method: string; url: string; body: unknown }[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (url === "/api/phone-approval/switch" && method === "GET")
      return Response.json(state);
    if (url === "/api/phone-approval/switch" && method === "PUT") {
      state.on = (body as { on: boolean }).on;
      return Response.json({ on: state.on });
    }
    return Response.json({ error: "no" }, { status: 404 });
  }) as unknown as typeof fetch;
  return sent;
}

async function page() {
  queryClient.setDefaultOptions({ queries: { retry: false } });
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

test("with the phone line set up, the administrator switches phone approval on, here", async () => {
  const sent = serve({ on: false, ready: true });
  const user = userEvent.setup({ document });
  const screen = await page();
  const toggle = await screen.findByRole("switch", {
    name: "Ring through the phone line",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(toggle.hasAttribute("data-disabled")).toBe(false);
  await user.click(toggle);
  await waitFor(() =>
    expect(
      sent.some(
        (entry) =>
          entry.method === "PUT" &&
          entry.url === "/api/phone-approval/switch" &&
          JSON.stringify(entry.body) === JSON.stringify({ on: true }),
      ),
    ).toBe(true),
  );
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  // Every change is in the audit log, and the screen says where.
  expect(screen.container.textContent).toContain(
    "Every change is recorded in Admin, then Audit.",
  );
});

test("without the phone line, the switch is there but off, and says what it needs", async () => {
  serve({ on: false, ready: false });
  const screen = await page();
  const toggle = await screen.findByRole("switch", {
    name: "Ring through the phone line",
  });
  expect(toggle.hasAttribute("data-disabled")).toBe(true);
  expect(screen.container.textContent).toContain(
    "Phone approval rings through the business's phone line. Buy phone answering and set up the line under Settings, then Connect your Data, then Phone line, first.",
  );
  const where = screen.getByText("Open Connect your Data").closest("a");
  expect(where?.getAttribute("href")).toBe("/settings/connected-accounts");
});
