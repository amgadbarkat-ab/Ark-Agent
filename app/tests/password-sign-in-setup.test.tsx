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
import { PasswordSignIn } from "@/components/auth/password-sign-in";
import { queryClient } from "@/query-client";

/**
 * DT Lab, 2 Dec 2026 (Eurodiagnosi pre-test, #109): after a reinstall the engine's database survived,
 * so the "Create administrator" screen was shown on an ArkAgent that already had one, and every try
 * ended in "This ArkAgent already has its administrator." A dead end. Once the server says an
 * administrator exists, the screen turns into signing in and says why.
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
const ALREADY = "This ArkAgent already has its administrator.";

type Answer = (method: string) => Response;

function serve(routes: Record<string, Answer>) {
  const calls: string[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      String(input instanceof Request ? input.url : input),
      "http://x",
    ).pathname;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    calls.push(`${method} ${url}`);
    const answer = routes[url];
    return answer
      ? answer(method)
      : Response.json({ message: "no" }, { status: 401 });
  }) as unknown as typeof fetch;
  return calls;
}

function renderSignIn() {
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <PasswordSignIn /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

async function fillAndMake(screen: ReturnType<typeof renderSignIn>) {
  const user = userEvent.setup({ document });
  await user.type(await screen.findByLabelText("Your name", {}, SLOW), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(screen.getByLabelText("Password"), "a-long-password");
  await user.type(
    screen.getByLabelText("The password again"),
    "a-long-password",
  );
  await user.click(
    screen.getByRole("button", { name: "Make the account and sign in" }),
  );
  return user;
}

test("an administrator that already exists turns the screen into signing in, and says so", async () => {
  let needed = true;
  serve({
    "/api/team/setup": (method) => {
      if (method === "GET") return Response.json({ needed });
      needed = false;
      return Response.json({ error: ALREADY }, { status: 409 });
    },
  });
  const screen = renderSignIn();
  await fillAndMake(screen);
  await waitFor(
    () =>
      expect(
        screen.getByText(
          "This ArkAgent already has its administrator. Sign in with the administrator's email and password.",
        ),
      ).toBeTruthy(),
    SLOW,
  );
  expect(screen.queryByLabelText("Your name")).toBeNull();
  expect(screen.queryByLabelText("The password again")).toBeNull();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
});

test("an account made whose sign-in then failed is not made a second time", async () => {
  const calls = serve({
    "/api/team/setup": (method) =>
      method === "GET"
        ? Response.json({ needed: true })
        : Response.json({ ok: true }, { status: 201 }),
  });
  const screen = renderSignIn();
  const user = await fillAndMake(screen);
  await waitFor(
    () => expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy(),
    SLOW,
  );
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  // The sign-in is refused here (no session is served), which is shown, and nothing else is sent.
  await screen.findByRole("alert", {}, SLOW);
  expect(calls.filter((call) => call === "POST /api/team/setup")).toHaveLength(
    1,
  );
});
