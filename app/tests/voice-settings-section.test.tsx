import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoiceSettingsSection } from "@/components/settings/voice-settings-section";
import { setLanguage } from "@/lib/i18n";
import type { ModelConnection } from "@/lib/models/queries";
import type { VoiceSettings } from "@/lib/voice/queries";
import { queryClient } from "@/query-client";

/**
 * Settings, then Models, Live voice (v0.1.72): an administrator switches live voice on, chooses the
 * speech model, and gives it a key, from one of their model connections or typed in. Held against a
 * fake server. The page names the function, never the outside provider, and never shows a key.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  cleanup();
  queryClient.clear();
  setLanguage("en");
});
afterAll(() => GlobalRegistrator.unregister());

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const off: VoiceSettings = {
  enabled: false,
  model: "gpt-realtime-2.1-mini",
  models: ["gpt-realtime-2.1-mini", "gpt-realtime-2.1", "gpt-realtime"],
  keySource: null,
  connectionId: null,
  connectionLabel: null,
  hasOwnKey: false,
  managedByDeployment: false,
  ready: false,
};

const connection = (over: Partial<ModelConnection>): ModelConnection => ({
  id: "c1",
  providerId: "openai",
  label: "Office key",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-5-mini",
  isDefault: false,
  hasKey: true,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...over,
});

const connections: ModelConnection[] = [
  connection({}),
  connection({ id: "c2", providerId: "anthropic", label: "Claude key" }),
  connection({ id: "c3", label: "Empty", hasKey: false }),
];

function serve(state: VoiceSettings) {
  const puts: unknown[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    if (url === "/api/models/connections")
      return Response.json({ connections });
    if (url === "/api/voice/settings" && init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      puts.push(body);
      state = {
        ...state,
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.model ? { model: body.model } : {}),
        ...(body.connectionId
          ? {
              connectionId: body.connectionId,
              keySource: "connection",
              hasOwnKey: false,
            }
          : {}),
        ...(body.apiKey
          ? { keySource: "own", hasOwnKey: true, connectionId: null }
          : {}),
      };
      state.ready = state.enabled && state.keySource !== null;
      return Response.json(state);
    }
    if (url === "/api/voice/settings") return Response.json(state);
    return Response.json({ error: "unexpected" }, { status: 404 });
  }) as typeof fetch;
  return puts;
}

function show() {
  return render(
    <QueryClientProvider client={queryClient}>
      <VoiceSettingsSection />
    </QueryClientProvider>,
  );
}

test("off by default; the key list offers only connections that can speak and have a key", async () => {
  serve(off);
  const screen = show();
  const toggle = await screen.findByRole("switch", { name: "Live voice" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText("Off.")).toBeTruthy();
  const model = screen.getByLabelText("Speech model") as HTMLSelectElement;
  expect(model.value).toBe("gpt-realtime-2.1-mini");
  expect([...model.options].map((o) => o.value)).toEqual(off.models);
  await waitFor(() =>
    expect(
      [...(screen.getByLabelText("Key") as HTMLSelectElement).options].map(
        (o) => o.textContent,
      ),
    ).toEqual(["Choose…", "Office key", "Enter a key"]),
  );
  // The function is named, never the outside provider.
  expect(document.body.textContent).not.toContain("OpenAI");
});

test("a model connection's key, then switched on, and the model changed", async () => {
  const puts = serve(off);
  const user = userEvent.setup({ document });
  const screen = show();
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Key") as HTMLSelectElement).options.length,
    ).toBe(3),
  );
  await user.selectOptions(screen.getByLabelText("Key"), "c1");
  await user.click(screen.getByRole("switch", { name: "Live voice" }));
  await user.selectOptions(
    screen.getByLabelText("Speech model"),
    "gpt-realtime-2.1",
  );
  await waitFor(() =>
    expect(puts).toEqual([
      { connectionId: "c1" },
      { enabled: true },
      { model: "gpt-realtime-2.1" },
    ]),
  );
  await waitFor(() =>
    expect(
      screen.getByText("On. Digital employees can take calls."),
    ).toBeTruthy(),
  );
});

test("a key typed in is sent once and never shown again", async () => {
  const puts = serve(off);
  const user = userEvent.setup({ document });
  const screen = show();
  await screen.findByLabelText("Key");
  await user.selectOptions(screen.getByLabelText("Key"), "own");
  const field = screen.getByLabelText("Speech service key") as HTMLInputElement;
  expect(field.type).toBe("password");
  await user.type(field, "sk-typed-secret");
  await user.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => expect(puts).toEqual([{ apiKey: "sk-typed-secret" }]));
  await waitFor(() =>
    expect(screen.getByText("A key is stored.")).toBeTruthy(),
  );
  expect(
    (screen.getByLabelText("Speech service key") as HTMLInputElement).value,
  ).toBe("");
  expect(document.body.innerHTML).not.toContain("sk-typed-secret");
});

test("a server refusal is shown as said", async () => {
  serve(off);
  const user = userEvent.setup({ document });
  const screen = show();
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x").pathname;
    if (url === "/api/models/connections")
      return Response.json({ connections });
    if (init?.method === "PUT")
      return Response.json(
        {
          error:
            "Choose a model connection or enter a key before switching live voice on.",
        },
        { status: 400 },
      );
    return Response.json(off);
  }) as typeof fetch;
  await user.click(await screen.findByRole("switch", { name: "Live voice" }));
  await waitFor(() =>
    expect(
      screen.getByText(
        "Choose a model connection or enter a key before switching live voice on.",
      ),
    ).toBeTruthy(),
  );
});

test("in Greek", async () => {
  setLanguage("el");
  serve({ ...off, managedByDeployment: true, ready: true, enabled: true });
  const screen = show();
  expect(
    await screen.findByRole("heading", { name: "Ζωντανή φωνή" }),
  ).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Ζωντανή φωνή" })).toBeTruthy();
  expect(
    screen.getByText("Ορίζεται από τις ρυθμίσεις αυτής της εγκατάστασης."),
  ).toBeTruthy();
});
