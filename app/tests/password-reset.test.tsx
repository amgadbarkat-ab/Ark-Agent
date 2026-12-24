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

/** "Reset password" on the sign-in page (v0.1.80): a code to the registered email, then a new password. */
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

function open(routes: Record<string, () => Response>, needed = false) {
  const sent: { path: string; body: unknown }[] = [];
  const secrets: (string | null)[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/team/setup") return Response.json({ needed });
    secrets.push(new Headers(init?.headers).get("x-ark-setup-token"));
    sent.push({ path, body: JSON.parse(String(init?.body ?? "null")) });
    return (
      routes[path]?.() ?? Response.json({ message: "no" }, { status: 401 })
    );
  }) as unknown as typeof fetch;
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <PasswordSignIn /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return { screen, sent, secrets, user: userEvent.setup({ document }) };
}

test("a person asks for a code, types it with a new password, and is back at signing in", async () => {
  // What the desktop gave its own window (lib/auth/setup-secret.ts): the reset carries it.
  sessionStorage.setItem("ark-setup", "this-window");
  const { screen, sent, secrets, user } = open({
    "/api/team/password-reset": () => Response.json({ request: "r-1" }),
    "/api/team/password-reset/confirm": () =>
      Response.json({ email: "ada@example.com" }),
  });
  await user.type(
    await screen.findByLabelText("Email", {}, SLOW),
    "ada@example.com",
  );
  await user.click(screen.getByRole("button", { name: "Reset password" }));
  // The address already typed is kept.
  expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(
    "ada@example.com",
  );
  // Somebody with no such mailbox is told what to do.
  screen.getByText(/ask your administrator/);
  // The same for everybody, on every page.
  screen.getByText(
    /The administrator resets the password in the ArkAgent window on the main computer\./,
  );
  await user.click(screen.getByRole("button", { name: "Send the code" }));

  await user.type(
    await screen.findByLabelText("Code from the email", {}, SLOW),
    "1234 5678",
  );
  const next = "Your new password (at least 10 characters)";
  await user.type(screen.getByLabelText(next), "a-new-password");
  await user.type(screen.getByLabelText("The password again"), "another-one");
  await user.click(
    screen.getByRole("button", { name: "Set the new password" }),
  );
  await screen.findByText("The two passwords are not the same.", {}, SLOW);
  expect(sent.length).toBe(1);

  await user.clear(screen.getByLabelText("The password again"));
  await user.type(
    screen.getByLabelText("The password again"),
    "a-new-password",
  );
  await user.click(
    screen.getByRole("button", { name: "Set the new password" }),
  );
  await screen.findByText(
    "Your new password is set. Sign in with it.",
    {},
    SLOW,
  );
  expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(
    "ada@example.com",
  );
  sessionStorage.removeItem("ark-setup");
  expect(secrets).toEqual(["this-window", "this-window"]);
  expect(sent).toEqual([
    {
      path: "/api/team/password-reset",
      body: { email: "ada@example.com", language: "en" },
    },
    {
      path: "/api/team/password-reset/confirm",
      body: {
        request: "r-1",
        email: "ada@example.com",
        code: "1234 5678",
        password: "a-new-password",
      },
    },
  ]);
});

test("a code that cannot be sent says why, and signing in is one step back", async () => {
  const { screen, user } = open({
    "/api/team/password-reset": () =>
      Response.json(
        { error: "No internet.", code: "offline" },
        { status: 503 },
      ),
  });
  await user.click(
    await screen.findByRole("button", { name: "Reset password" }, SLOW),
  );
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.click(screen.getByRole("button", { name: "Send the code" }));
  await screen.findByText("No internet.", {}, SLOW);
  expect(screen.queryByLabelText("Code from the email")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to sign in" }));
  screen.getByRole("button", { name: "Sign in" });
});

test("a new ArkAgent with no administrator yet has no password to reset", async () => {
  const { screen } = open({}, true);
  await screen.findByLabelText("Your name", {}, SLOW);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Reset password" })).toBeNull(),
  );
});
