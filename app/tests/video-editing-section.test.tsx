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
import { VideoEditingSection } from "@/components/settings/builtin-tools-section";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const originalFetch = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = originalFetch;
});

/**
 * Amgad could not find Vitrina anywhere (15 Dec 2026). The place a person turns video on for it now
 * says which digital employee uses it, and links to it in the Marketplace.
 */
test("Video editing names Vitrina and links to it", async () => {
  global.fetch = (async (input: RequestInfo | URL) =>
    String(input).endsWith("/api/video/status")
      ? Response.json({
          enabled: true,
          ready: true,
          problem: null,
          ffmpeg: "/usr/bin/ffmpeg",
          mediaDir: "/home/a/ArkAgent/media",
        })
      : new Response(null, { status: 404 })) as unknown as typeof fetch;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree: createRootRoute({ component: VideoEditingSection }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  const link = await screen.findByRole(
    "link",
    { name: "Vitrina Property Video" },
    { timeout: 5000 },
  );
  expect(link.getAttribute("href")).toBe("/marketplace/vitrina");
});
