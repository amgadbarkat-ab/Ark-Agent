import { describe, expect, test } from "bun:test";
import { testWorker } from "./test-helpers";

const EXPORT_SECRET = "export-secret-for-tests-0123456789abcdef";
const RELAY_SECRET = "relay-secret-for-tests-0123456789abcdef";
const WEBHOOK_SECRET = "whsec_test";
const DAY = 86400;

const config = {
  require_proof: false,
  rate_limit_seconds: 300,
  export_secret: EXPORT_SECRET,
  relay_secret: RELAY_SECRET,
  stripe_webhook_secret: WEBHOOK_SECRET,
};

const install = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function exported(t: ReturnType<typeof testWorker>) {
  const response = await t.signed(
    "/checkin/export/",
    EXPORT_SECRET,
    '{"want":"export"}',
  );
  expect(response.status).toBe(200);
  return (await response.json()) as {
    installs: Array<{ customerId: string }>;
    phone: Array<{ customerId: string; balanceMils: number }>;
    ledger: Array<{ customerId: string }>;
  };
}

describe("records are kept 1 week after a customer's service ends, phone records included (task #24)", () => {
  test("the nightly sweep deletes what ended more than a week ago, and nothing that still runs", async () => {
    const t = testWorker(config);
    const t0 = t.clock.now;
    const iso = (at: number) => new Date(at * 1000).toISOString();
    const checkin = (
      n: number,
      customer: string,
      endsAt: number,
      phoneLine = false,
    ) =>
      t.post("/checkin/", {
        customerId: customer,
        installId: install(n),
        version: "0.1.73",
        status: "trial",
        daysLeft: 1,
        endsAt: iso(endsAt),
        phoneLine,
      });
    expect((await checkin(1, "old-shop", t0 + DAY)).status).toBe(204);
    expect((await checkin(2, "live-shop", t0 + 60 * DAY)).status).toBe(204);
    // A phone line used once, then nothing; and one with prepaid money left on it.
    const charge = (customer: string) =>
      t.signed(
        "/checkin/phone/",
        RELAY_SECRET,
        JSON.stringify({
          action: "charge",
          customerId: customer,
          callId: `CA${"1".repeat(32)}`,
          parts: [{ kind: "incoming", seconds: 60 }],
        }),
        false,
      );
    expect((await charge("old-phone")).status).toBe(200);
    const paid = await t.stripe(WEBHOOK_SECRET, {
      id: "evt_topup",
      type: "checkout.session.async_payment_succeeded",
      data: {
        object: {
          id: "cs_test_rich",
          client_reference_id: "rich-phone",
          payment_status: "paid",
          metadata: { phone_blocks: "1" },
        },
      },
    });
    expect(paid.status).toBe(200);

    // Six days after old-shop's trial ended: everything is still kept.
    t.clock.now = t0 + 7 * DAY;
    await t.scheduled();
    let data = await exported(t);
    expect(data.installs.map((i) => i.customerId).sort()).toEqual([
      "live-shop",
      "old-shop",
    ]);
    expect(data.phone.map((p) => p.customerId).sort()).toEqual([
      "old-phone",
      "rich-phone",
    ]);

    // Over a week after: old-shop's check-in and old-phone's phone records are gone.
    t.clock.now = t0 + 9 * DAY;
    await t.scheduled();
    data = await exported(t);
    expect(data.installs.map((i) => i.customerId)).toEqual(["live-shop"]);
    expect(data.phone.map((p) => p.customerId)).toEqual(["rich-phone"]);
    expect(data.phone[0]?.balanceMils).toBe(23400);
    expect(data.ledger.map((l) => l.customerId)).toEqual(["rich-phone"]);
  });

  test("a check-in runs the sweep at most once an hour", async () => {
    const t = testWorker(config);
    const t0 = t.clock.now;
    const body = (n: number, customer: string, endsAt: number) => ({
      customerId: customer,
      installId: install(n),
      version: "0.1.73",
      status: "trial",
      daysLeft: 1,
      endsAt: new Date(endsAt * 1000).toISOString(),
    });
    await t.post("/checkin/", body(1, "old-shop", t0 - 30 * DAY));
    // The first check-in swept already (old-shop's own row came after it); 10 minutes later, no sweep.
    t.clock.now = t0 + 600;
    await t.post("/checkin/", body(2, "other-shop", t0 + 30 * DAY));
    expect(
      (await exported(t)).installs.map((i) => i.customerId).sort(),
    ).toEqual(["old-shop", "other-shop"]);
    // An hour later, the next check-in sweeps: old-shop's ended a month ago, and its last check-in is 8 days old.
    t.clock.now = t0 + 8 * DAY;
    await t.post("/checkin/", body(3, "third-shop", t0 + 30 * DAY));
    expect(
      (await exported(t)).installs.map((i) => i.customerId).sort(),
    ).toEqual(["other-shop", "third-shop"]);
  });
});
