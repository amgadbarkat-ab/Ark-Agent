/**
 * What the app hears about money beside the balance: each call's cost, the month, and that a line is
 * not billed at all. And the voice Twilio is told to read the Greek sentences with.
 */
import { describe, expect, test } from "bun:test";
import type { Line } from "../relay";
import { accountSid, callId, demoLine, setup, until } from "./harness";

const billedLine: Line = {
  ...demoLine,
  name: "billed-shop",
  number: "+302101111111",
  fallback: "+306911111111",
};
const VOICE = '<Say language="el-GR" voice="Google.el-GR-Standard-B">';

async function billed() {
  const t = setup({ balance: 10_000, timing: { retryMs: 40 } });
  await t.admin("add", { line: billedLine });
  await t.admin("bill", { name: "billed-shop", customerId: "demo-phone" });
  return t;
}
type Told = { messages(): Record<string, unknown>[] };
const told = (desk: Told, type: string) =>
  desk.messages().filter((message) => message.type === type);

describe("what the app hears about money", () => {
  test("a call's cost when it ends, and again with its hand-over in it", async () => {
    const t = await billed();
    const desk = await t.connectedDesk();
    await until(() => told(desk, "phone.balance").length > 0);
    expect(told(desk, "phone.balance").at(-1)).toMatchObject({
      month: { minutes: 0, mils: 0 },
    });
    await t.voice(billedLine, 1);
    await t.status(billedLine, 1, "completed", 61);
    expect(told(desk, "call.charge")).toEqual([
      { type: "call.charge", callId: callId(1), minutes: 2, mils: 258 },
    ]);
    await t.dialed(billedLine, 1, 30);
    expect(told(desk, "call.charge").at(-1)).toEqual({
      type: "call.charge",
      callId: callId(1),
      minutes: 3,
      mils: 451,
    });
    expect(told(desk, "phone.balance").at(-1)).toMatchObject({
      month: { minutes: 3, mils: 451 },
    });
  });

  test("a charge taken while the app was closed is told once it is back, once", async () => {
    const t = await billed();
    await t.voice(billedLine, 2);
    await t.status(billedLine, 2, "completed", 60);
    const desk = await t.connectedDesk();
    await until(() => told(desk, "call.charge").length > 0);
    expect(told(desk, "call.charge")).toEqual([
      { type: "call.charge", callId: callId(2), minutes: 1, mils: 129 },
    ]);
    const next = await t.connectedDesk();
    await until(() => told(next, "phone.balance").length > 0);
    expect(told(next, "call.charge")).toEqual([]);
  });

  test("an older blackark.uk that tells neither: the balance goes on as before", async () => {
    const t = await billed();
    t.bank.old = true;
    const desk = await t.connectedDesk();
    await until(() => told(desk, "phone.balance").length > 0);
    await t.voice(billedLine, 3);
    await t.status(billedLine, 3, "completed", 60);
    expect(told(desk, "phone.balance").at(-1)).toMatchObject({
      balanceMils: 10_000 - 129,
    });
    expect(told(desk, "phone.balance").at(-1)).not.toHaveProperty("month");
    expect(told(desk, "call.charge")).toEqual([]);
  });

  test("a line that is not billed says so; a billed one does not", async () => {
    const t = setup({});
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    expect(told(desk, "phone.unbilled")).toHaveLength(1);
    const paid = await billed();
    const other = await paid.connectedDesk();
    await until(() => told(other, "phone.balance").length > 0);
    expect(told(other, "phone.unbilled")).toEqual([]);
  });
});

describe("the Greek sentences on Twilio", () => {
  test("a call nobody can take, and one whose time is up, are read by a Greek voice", async () => {
    const t = setup({});
    const line = { ...demoLine, fallback: undefined };
    await t.admin("add", { line });
    expect(await t.voice(line, 4)).toContain(VOICE);
    const unknown = await t.post("/twilio/voice", {
      AccountSid: accountSid,
      CallSid: callId(5),
      From: "+306912345678",
      To: "+302109999999",
    });
    expect(await unknown.text()).toContain(VOICE);
  });
});
