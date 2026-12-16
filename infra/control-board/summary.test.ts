import { expect, test } from "bun:test";
import { demoExport } from "./standins";
import {
  CHECKIN_STALE_MS,
  checkinDataStale,
  checkinDataUpdatedAt,
} from "./summary";

const NOW = Date.parse("2026-12-15T10:00:00.000Z");

test("the check-in data is as old as the older of the fetch and the export", () => {
  const data = demoExport(NOW - 3_600_000);
  expect(checkinDataUpdatedAt(data, NOW)).toBe(NOW - 3_600_000);
  expect(checkinDataUpdatedAt(demoExport(NOW), NOW - 60_000)).toBe(
    NOW - 60_000,
  );
  expect(checkinDataUpdatedAt(null, null)).toBeNull();
  expect(
    checkinDataUpdatedAt({ ...demoExport(NOW), generatedAt: "nonsense" }, NOW),
  ).toBe(NOW);
});

test("stale after a day, not before; no data is not called stale", () => {
  expect(checkinDataStale(NOW - CHECKIN_STALE_MS + 1, NOW)).toBe(false);
  expect(checkinDataStale(NOW - CHECKIN_STALE_MS - 1, NOW)).toBe(true);
  expect(checkinDataStale(null, NOW)).toBe(false);
});
