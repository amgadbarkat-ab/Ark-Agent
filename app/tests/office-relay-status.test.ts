import { afterAll, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// A browser, as the app runs in: TanStack asks again on a timer only where there is a window, and
// decides that when it is first loaded, so it is loaded after the window exists.
beforeAll(() => GlobalRegistrator.register());
const load = async () => ({
  ...(await import("@tanstack/react-query")),
  ...(await import("@/lib/team/office")),
});
afterAll(() => GlobalRegistrator.unregister());

/**
 * Amgad's test, 15 Dec 2026: after he switched on "outside the office", Settings said "Connecting to
 * BlackArk's relay…" for as long as he watched. The server had found the relay unreachable, but the
 * screen never asked again. While the relay is switched on and not connected, it keeps asking.
 */
function status(remote: {
  enabled: boolean;
  connected: boolean;
  error: string | null;
}) {
  return {
    enabled: true,
    listening: true,
    port: 52443,
    addresses: ["192.168.1.14"],
    fingerprint: "a".repeat(64),
    joinCode: "ARK-x",
    error: null,
    remote: { available: true, ...remote },
  };
}

test("a relay still connecting is asked about again, and its error shows", async () => {
  const answers = [
    status({ enabled: true, connected: false, error: null }),
    status({
      enabled: true,
      connected: false,
      error: "BlackArk's relay cannot be reached from this computer.",
    }),
  ];
  let asked = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json(answers[Math.min(asked++, answers.length - 1)])) as never;
  try {
    const { focusManager, QueryClient, QueryObserver, officeQueryOptions } =
      await load();
    focusManager.setFocused(true);
    const client = new QueryClient();
    const observer = new QueryObserver(client, officeQueryOptions());
    const seen: (string | null | undefined)[] = [];
    const unsubscribe = observer.subscribe((result) => {
      seen.push(result.data?.remote.error);
    });
    const deadline = Date.now() + 10_000;
    while (!seen.includes(answers[1].remote.error) && Date.now() < deadline) {
      await Bun.sleep(100);
    }
    unsubscribe();
    expect(seen).toContain(answers[1].remote.error);
  } finally {
    globalThis.fetch = original;
  }
}, 15_000);

test("once connected, or switched off, it stops asking", async () => {
  const { officeQueryOptions } = await load();
  const options = officeQueryOptions();
  const interval = options.refetchInterval as unknown as (query: {
    state: { data: unknown };
  }) => number | false;
  expect(
    interval({
      state: { data: status({ enabled: true, connected: true, error: null }) },
    }),
  ).toBe(false);
  expect(
    interval({
      state: {
        data: status({ enabled: false, connected: false, error: null }),
      },
    }),
  ).toBe(false);
});
