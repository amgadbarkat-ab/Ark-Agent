import { expect, test } from "bun:test";
import { demoExport } from "./standins";
import {
  CHECKIN_STALE_MS,
  checkinDataStale,
  checkinDataUpdatedAt,
  customerRows,
  timeline,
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

test("a licence key BlackArk signed outside Stripe, seen at check-in, makes the customer paid with its plan", () => {
  const base = demoExport(NOW);
  const data = {
    ...base,
    installs: [],
    licences: [],
    phone: [],
    ledger: [],
    licencesSeen: [
      {
        customerId: "eurodiagnosi",
        kind: "license",
        plan: "team",
        seats: 1,
        maxAgents: 20,
        addons: ["phone"],
        validUntil: "2027-01-03T00:00:00+02:00",
        firstSeen: "2026-12-18T08:00:00Z",
        lastSeen: "2026-12-18T09:00:00Z",
      },
      {
        customerId: "old-shop",
        kind: "license",
        plan: "agent",
        seats: 1,
        maxAgents: null,
        addons: [],
        validUntil: "2026-12-01T00:00:00Z",
        firstSeen: "2026-11-01T08:00:00Z",
        lastSeen: "2026-11-20T09:00:00Z",
      },
    ],
  };
  const rows = customerRows(data, NOW);
  const euro = rows.find((row) => row.customerId === "eurodiagnosi");
  expect(euro?.plan).toBe("paid");
  expect(euro?.planName).toBe("team");
  expect(euro?.addons).toEqual(["phone"]);
  // A key that has run out says nothing about today.
  expect(rows.find((row) => row.customerId === "old-shop")?.plan).toBe("ended");
  expect(
    timeline(data, "eurodiagnosi", []).map((event) => event.kind),
  ).toContain("licence-seen");
});
