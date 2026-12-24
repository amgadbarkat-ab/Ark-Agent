import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const calls: string[] = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => {
    calls.push(command);
    // What a computer ArkAgent was never set up on answers. The rest it answers with nothing.
    if (command === "default_root") return "/tmp/arkagent-setup-window-test";
    if (command === "already_running") return false;
    if (command === "harnesses" || command === "providers") return [];
    if (command === "already_configured") {
      return {
        values: {},
        saved: {
          modelApiKeys: { openai: false, anthropic: false },
          modelSessions: { openai: false, anthropic: false },
        },
      };
    }
    return null;
  },
}));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
// As App.test.tsx does: the brand marks are a Vite glob, which bun cannot load.
mock.module("./Mark", () => ({
  Mark: ({ name }: { name: string }) => <span>{name}</span>,
}));

const { act, cleanup, render } = await import("@testing-library/react");
const { SetupWindow } = await import("./SetupWindow");

afterEach(() => {
  cleanup();
  calls.length = 0;
  localStorage.clear();
});

/**
 * Opened, and what it asks the desktop on opening answered and drawn. A test that ends before that
 * leaves React drawing after this file has taken its window away, which fails the run between files.
 */
async function open() {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<SetupWindow />);
  });
  return view;
}

/**
 * v0.1.50 (Amgad, 16 and 19 Nov): one release for everyone, and nothing trial- or customer-specific
 * in it. The "Import trial profile" button beside EN / ΕΛ (#109, v0.1.37) is gone; a trial profile
 * is loaded by BlackArk staff from the import folder in the setup session (docs/trials/README.md).
 */
test("the setup window offers no trial profile import, in English or Greek", async () => {
  const english = await open();
  expect(english.getByRole("button", { name: "English" })).toBeTruthy();
  expect(english.queryByText("Import trial profile")).toBeNull();
  expect(english.container.querySelector('input[type="file"]')).toBeNull();
  cleanup();

  localStorage.setItem("arkagent.setup.language", "el");
  const greek = await open();
  expect(greek.queryByText("Εισαγωγή προφίλ δοκιμής")).toBeNull();
  expect(greek.container.textContent ?? "").not.toMatch(/arktrial|δοκιμής/i);
  expect(calls).not.toContain("save_trial_profile");
});
