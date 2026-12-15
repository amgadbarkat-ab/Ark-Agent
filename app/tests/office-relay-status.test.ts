import { expect, test } from "bun:test";
import { officeQueryOptions } from "@/lib/team/office";

/**
 * Amgad's test, 15 Dec 2026: after he switched on "outside the office", Settings said "Connecting to
 * BlackArk's relay…" for as long as he watched. The server had found the relay unreachable, but the
 * screen never asked again. While the relay is switched on and not connected, it asks every few
 * seconds; once connected, or switched off, it stops.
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

const every = (data: unknown) =>
  (
    officeQueryOptions().refetchInterval as unknown as (query: {
      state: { data: unknown };
    }) => number | false
  )({ state: { data } });

test("a relay still connecting, or that failed, is asked about again", () => {
  expect(every(status({ enabled: true, connected: false, error: null }))).toBe(
    3_000,
  );
  expect(
    every(status({ enabled: true, connected: false, error: "unreachable" })),
  ).toBe(3_000);
});

test("once connected, or switched off, or not offered, it stops asking", () => {
  expect(every(status({ enabled: true, connected: true, error: null }))).toBe(
    false,
  );
  expect(every(status({ enabled: false, connected: false, error: null }))).toBe(
    false,
  );
  expect(every(null)).toBe(false);
});
