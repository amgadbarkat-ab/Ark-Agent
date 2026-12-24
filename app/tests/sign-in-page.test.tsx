import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@/components/theme-provider";
import { EL } from "../../shared/i18n/el";

/** The sign-in page as a customer meets it: its look is shared with the setup window (v0.1.81). */
beforeAll(() => GlobalRegistrator.register({ url: "http://127.0.0.1:3010/" }));
const { queryClient } = await import("@/query-client");
const { Route: SignRoute } = await import("@/routes/sign");
afterEach(() => {
  cleanup();
  queryClient.clear();
  localStorage.clear();
  document.documentElement.className = "";
});
const originalDefaults = queryClient.getDefaultOptions();
const originalFetch = global.fetch;
afterAll(async () => {
  queryClient.setDefaultOptions(originalDefaults);
  global.fetch = originalFetch;
  mock.restore();
  await GlobalRegistrator.unregister();
});

const SLOW = { timeout: 5000 };

function open(needed = false) {
  const sent: string[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/team/setup" && (init?.method ?? "GET") === "GET")
      return Response.json({ needed });
    if (path === "/api/auth-providers" || path.endsWith("/providers"))
      return Response.json({ providers: [], sso: false, password: true });
    sent.push(path);
    return Response.json({ message: "no" }, { status: 401 });
  }) as unknown as typeof fetch;
  queryClient.setDefaultOptions({ queries: { retry: false } });
  queryClient.setQueryData(["auth", "providers"], {
    providers: [],
    sso: false,
    password: true,
  });
  const root = createRootRoute();
  const sign = createRoute({
    getParentRoute: () => root,
    path: "/sign",
    component: SignRoute.options.component,
    validateSearch: SignRoute.options.validateSearch as never,
  });
  const router = createRouter({
    routeTree: root.addChildren([sign as never]),
    history: createMemoryHistory({ initialEntries: ["/sign"] }),
  });
  const screen = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <RouterProvider router={router as never} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { screen, sent, user: userEvent.setup({ document }) };
}

test("signing in says who it is for, and the fields are the ones a password manager fills", async () => {
  const { screen } = open();
  await screen.findByRole("heading", { name: "Sign in to ArkAgent" }, SLOW);
  screen.getByText("Welcome back");
  screen.getByText("Trained for the role");
  const email = (await screen.findByLabelText(
    "Email",
    {},
    SLOW,
  )) as HTMLInputElement;
  const password = screen.getByLabelText("Password") as HTMLInputElement;
  expect([email.id, email.type, email.autocomplete]).toEqual([
    "team-email",
    "email",
    "email",
  ]);
  expect([password.id, password.type, password.autocomplete]).toEqual([
    "team-password",
    "password",
    "current-password",
  ]);
  // Joining a company is done in the setup window, before this page: nothing here pretends to do it.
  expect(screen.queryByText(/join/i)).toBeNull();
});

test("the keyboard goes from the address to the password, its eye, signing in and the reset", async () => {
  const { screen, user } = open();
  (await screen.findByLabelText("Email", {}, SLOW)).focus();
  const order: string[] = [];
  for (let i = 0; i < 4; i++) {
    await user.tab();
    const at = document.activeElement as HTMLElement;
    order.push(at.id || at.getAttribute("aria-label") || at.textContent || "");
  }
  expect(order).toEqual([
    "team-password",
    "Show password",
    "Sign in",
    "Reset password",
  ]);
});

test("the eye shows what was typed in its own field, and hides it again when the form is sent", async () => {
  const { screen, user } = open(true);
  const password = (await screen.findByLabelText(
    "Password",
    {},
    SLOW,
  )) as HTMLInputElement;
  const again = screen.getByLabelText("The password again") as HTMLInputElement;
  await user.type(password, "a-long-password");
  const [first] = screen.getAllByRole("button", { name: "Show password" });
  await user.click(first as HTMLElement);
  expect([password.type, again.type]).toEqual(["text", "password"]);
  expect(password.autocomplete).toBe("new-password");
  expect(password.value).toBe("a-long-password");
  expect(
    screen
      .getByRole("button", { name: "Hide password" })
      .getAttribute("aria-controls"),
  ).toBe("team-password");
  await user.type(screen.getByLabelText("Your name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(again, "another-password");
  await user.click(
    screen.getByRole("button", { name: "Make the account and sign in" }),
  );
  await screen.findByText("The two passwords are not the same.", {}, SLOW);
  expect(password.type).toBe("password");
});

test("making the first account is not a welcome back", async () => {
  const { screen } = open(true);
  await screen.findByText(/Make the administrator's account/, {}, SLOW);
  screen.getByText("Your first account");
  expect(screen.queryByText("Welcome back")).toBeNull();
});

test("resetting a password has its own heading, and Back returns to signing in", async () => {
  const { screen, user } = open();
  await user.click(
    await screen.findByRole("button", { name: "Reset password" }, SLOW),
  );
  await screen.findByRole("heading", { name: "Forgot your password?" }, SLOW);
  await user.click(screen.getByRole("button", { name: "Back to sign in" }));
  await screen.findByRole("heading", { name: "Sign in to ArkAgent" }, SLOW);
});

test("light and dark are chosen here too, and the computer's own setting stands until then", async () => {
  const { screen, user } = open();
  await screen.findByLabelText("Email", {}, SLOW);
  const choice = (name: string) => screen.getByRole("radio", { name });
  expect(choice("System").getAttribute("aria-checked")).toBe("true");
  await user.click(choice("Dark"));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  await user.click(choice("Light"));
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(localStorage.getItem("arkagent-theme")).toBe("light");
});

test("Need help? shows the support address and copies it, and sends nothing", async () => {
  const { screen, sent, user } = open();
  await user.click(
    await screen.findByRole("button", { name: "Need help?" }, SLOW),
  );
  screen.getByText("support@blackark.uk");
  expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  await user.click(screen.getByRole("button", { name: "Copy the address" }));
  await screen.findByText("Copied.", {}, SLOW);
  await waitFor(async () =>
    expect(await navigator.clipboard.readText()).toBe("support@blackark.uk"),
  );
  expect(sent).toEqual([]);
});

test("the new words of the page have their Greek", () => {
  for (const text of [
    "Trained for the role",
    "Welcome back",
    "Your first account",
    "Account access",
    "Forgot your password?",
    "Open your workspace and meet your digital team.",
    "Show password",
    "Hide password",
  ])
    expect(EL[text], text).toBeTruthy();
});
