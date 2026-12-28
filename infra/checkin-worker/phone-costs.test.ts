/**
 * What the phone relay hears with a charge, so the app can show a call's cost and the month's total:
 * both read from the ledger that the balance is taken from, never worked out a second time.
 */
import { describe, expect, test } from "bun:test";
import { hmacHex } from "./crypto";
import { testWorker } from "./test-helpers";

const SECRET = "relay-secret-for-tests-0123456789abcdef";
const BOARD = "board-secret-for-tests-0123456789abcdef0";
const callId = (n: number) => `CA${String(n).padStart(32, "0")}`;

function setup(balance: number) {
  const made = testWorker({ relay_secret: SECRET, board_secret: BOARD });
  const at = (iso: string) => {
    made.clock.now = Date.parse(iso) / 1000;
  };
  const relay = async (body: Record<string, unknown>) => {
    const text = JSON.stringify({ customerId: "demo-phone", ...body });
    const response = await made.post("/checkin/phone/", text, {
      "x-ark-time": String(made.clock.now),
      "x-ark-signature": await hmacHex(SECRET, `${made.clock.now}.${text}`),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      balanceMils: number;
      month: { minutes: number; mils: number };
      call?: { minutes: number; mils: number };
    };
  };
  const fund = async () => {
    // Any first request makes the tables; the account is then credited directly.
    await relay({ action: "balance" });
    made.db.exec(
      `INSERT INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES ('demo-phone', ${balance}, 'a')`,
    );
  };
  const charge = (n: number, kind: string, seconds: number) =>
    relay({ action: "charge", callId: callId(n), parts: [{ kind, seconds }] });
  const board = async () => {
    const text = JSON.stringify({
      action: "customer",
      actor: "amgad",
      customerId: "demo-phone",
    });
    const nonce = "abcdefghijklmnopqrstuvwx";
    const response = await made.post("/checkin/board/", text, {
      "x-ark-time": String(made.clock.now),
      "x-ark-nonce": nonce,
      "x-ark-signature": await hmacHex(
        BOARD,
        `${made.clock.now}.${nonce}.${text}`,
      ),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      phone: { month: { minutes: number; mils: number } };
    };
  };
  return { at, relay, fund, charge, board };
}

describe("what a call cost, and the month", () => {
  test("a charge answers with the call's whole cost, its hand-over included, however often it is sent", async () => {
    const { at, fund, charge } = setup(10_000);
    at("2027-01-12T10:00:00Z");
    await fund();
    // 61 seconds are two minutes at €0.129; the hand-over to a mobile is one at €0.193.
    expect((await charge(1, "incoming", 61)).call).toEqual({
      minutes: 2,
      mils: 258,
    });
    expect((await charge(1, "mobile", 30)).call).toEqual({
      minutes: 3,
      mils: 451,
    });
    const again = await charge(1, "mobile", 30);
    expect(again.call).toEqual({ minutes: 3, mils: 451 });
    expect(again.balanceMils).toBe(10_000 - 451);
    expect(again.month).toEqual({ minutes: 3, mils: 451 });
  });

  test("the month is Greece's month, and holds calls only, not top-ups", async () => {
    const { at, relay, fund, charge } = setup(10_000);
    // 23:30 on 31 January in Athens: still January there.
    at("2027-01-31T21:30:00Z");
    await fund();
    await charge(1, "incoming", 60);
    expect((await relay({ action: "balance" })).month).toEqual({
      minutes: 1,
      mils: 129,
    });
    // 00:30 on 1 February in Athens, though it is still January in UTC.
    at("2027-01-31T22:30:00Z");
    expect((await relay({ action: "balance" })).month).toEqual({
      minutes: 0,
      mils: 0,
    });
    expect((await charge(2, "landline", 120)).month).toEqual({
      minutes: 2,
      mils: 280,
    });
    // In summer the month begins three hours before UTC's.
    at("2027-06-30T20:59:00Z");
    await charge(3, "incoming", 60);
    at("2027-06-30T21:01:00Z");
    expect((await relay({ action: "balance" })).month.mils).toBe(0);
  });

  test("what the balance could not pay is not shown as cost", async () => {
    const { at, fund, charge } = setup(100);
    at("2027-01-12T10:00:00Z");
    await fund();
    const view = await charge(1, "incoming", 60);
    expect(view.balanceMils).toBe(0);
    expect(view.call).toEqual({ minutes: 1, mils: 100 });
    expect(view.month).toEqual({ minutes: 1, mils: 100 });
  });

  test("another customer's calls are never counted", async () => {
    const { at, relay, fund, charge } = setup(10_000);
    at("2027-01-12T10:00:00Z");
    await fund();
    await charge(1, "incoming", 60);
    const other = await relay({ action: "balance", customerId: "demo-other" });
    expect(other.month).toEqual({ minutes: 0, mils: 0 });
  });

  test("the Control Board reads the same month as the customer's app", async () => {
    const { at, fund, charge, board } = setup(10_000);
    at("2027-01-12T10:00:00Z");
    await fund();
    await charge(1, "incoming", 61);
    expect((await board()).phone.month).toEqual({ minutes: 2, mils: 258 });
  });
});
