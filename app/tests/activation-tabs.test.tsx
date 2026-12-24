import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActivationTabs } from "@/components/activation/activation-tabs";
import type { Activation } from "@/lib/trial/queries";
import { queryClient } from "@/query-client";

/**
 * The two ways to activate, as two tabs (v0.1.81): a free trial, or a key the person already has.
 * One of them shows at a time, and going to the other and back loses nothing.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

const TRIAL = "Start a free 7-day trial";
const KEY = "I have a licence or trial key";
const KEY_FIELD = "Trial activation code or licence key";

function answerWith(...answers: Response[]) {
  globalThis.fetch = (async () =>
    (answers.shift() ?? Response.json({})).clone()) as unknown as typeof fetch;
}

const none = {
  state: "none",
  allowed: false,
  selfServeTrial: true,
} as unknown as Activation;

const show = (activation: Activation | undefined) =>
  render(
    <QueryClientProvider client={queryClient}>
      <ActivationTabs activation={activation} onActivated={() => {}} />
    </QueryClientProvider>,
  );

test("the trial is open first, and the key form is behind its own tab", async () => {
  const user = userEvent.setup({ document });
  const screen = show(none);
  expect(
    screen
      .getAllByRole("tab")
      .map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]),
  ).toEqual([
    [TRIAL, "true"],
    [KEY, "false"],
  ]);
  expect(screen.getByRole("textbox", { name: "Company" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: KEY_FIELD })).toBeNull();

  await user.click(screen.getByRole("tab", { name: KEY }));
  expect(screen.getByRole("textbox", { name: KEY_FIELD })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Company" })).toBeNull();
});

test("where no trial can be started, only the key form shows, without tabs", () => {
  for (const activation of [{ ...none, selfServeTrial: false }, undefined]) {
    const screen = show(activation);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.queryByText(TRIAL)).toBeNull();
    expect(screen.getByRole("textbox", { name: KEY_FIELD })).toBeTruthy();
    cleanup();
  }
});

test("what was typed, an error and the code step stay in their own tab", async () => {
  answerWith(
    Response.json({ sent: true }, { status: 202 }),
    Response.json(
      { error: "This licence key is not signed by BlackArk." },
      { status: 400 },
    ),
  );
  const user = userEvent.setup({ document });
  const screen = show(none);
  await user.type(screen.getByLabelText("Your name"), "Maria");
  await user.type(screen.getByLabelText("Company"), "Lambrou Winery");
  await user.click(screen.getByRole("tab", { name: KEY }));
  await user.type(screen.getByLabelText(KEY_FIELD), "ARK1-abc");
  await user.click(screen.getByRole("tab", { name: TRIAL }));
  expect(screen.getByRole("textbox", { name: "Company" })).toHaveProperty(
    "value",
    "Lambrou Winery",
  );
  await user.type(screen.getByLabelText("Email"), "maria@lambrou.example");
  await user.click(screen.getByRole("button", { name: "Email me a code" }));
  const code = "The 6-digit code we sent to maria@lambrou.example";
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: code })).toBeTruthy(),
  );
  await user.type(screen.getByLabelText(code), "123");

  await user.click(screen.getByRole("tab", { name: KEY }));
  expect(screen.getByRole("textbox", { name: KEY_FIELD })).toHaveProperty(
    "value",
    "ARK1-abc",
  );
  await user.click(screen.getByRole("button", { name: "Activate" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "This licence key is not signed by BlackArk.",
    ),
  );

  await user.click(screen.getByRole("tab", { name: TRIAL }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("textbox", { name: code })).toHaveProperty(
    "value",
    "123",
  );
  await user.click(screen.getByRole("tab", { name: KEY }));
  expect(screen.getByRole("alert")).toBeTruthy();
});

test("the arrow keys go from one tab to the other", async () => {
  const user = userEvent.setup({ document });
  const screen = show(none);
  await user.click(screen.getByRole("tab", { name: TRIAL }));
  await user.keyboard("{ArrowRight}");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: KEY })),
  );
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("textbox", { name: KEY_FIELD })).toBeTruthy();
});
