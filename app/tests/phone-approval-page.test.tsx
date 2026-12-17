import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { queryClient } from "@/query-client";
import { Route } from "@/routes/_authed/settings/phone-approval";

/**
 * Phone approval made real (v0.1.72): once the business's phone line is set up, an administrator
 * switches approval calls on here, and they then ring the person's phone through the line.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterEach(() => queryClient.clear());
// The tests turn retrying off on the app's one client; it is put back so no other file inherits that.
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

function serve(settings: Record<string, unknown>) {
  const sent: { method: string; url: string; body: unknown }[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (url === "/api/phone-approval/settings" && method === "GET")
      return Response.json(settings);
    if (url === "/api/phone-approval/switch")
      return Response.json({ on: true });
    if (url === "/api/agents") return Response.json({ agents: [] });
    return Response.json({ error: "no" }, { status: 404 });
  }) as unknown as typeof fetch;
  return sent;
}

function page() {
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const Page = Route.options.component as () => React.JSX.Element;
  return render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
}

const base = { phone: null, hasPin: false, agentIds: [] };

test("an administrator switches approval calls on, to ring through the phone line", async () => {
  const sent = serve({
    ...base,
    provider: "off",
    approvalCalls: { on: false },
  });
  const user = userEvent.setup({ document });
  const screen = page();
  const toggle = await screen.findByRole("switch", {
    name: "Ring through the phone line",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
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
});

test("once on, it says calls ring the person's own phone, and nobody else sees the switch", async () => {
  serve({ ...base, provider: "phone-line", approvalCalls: null });
  const screen = page();
  await screen.findByText(
    "Calls ring your phone through the business's phone line, and are paid from the phone balance.",
  );
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.container.textContent).not.toContain(
    "Calls ring inside ArkAgent",
  );
});
