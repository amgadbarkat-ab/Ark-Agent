/**
 * Outgoing calls by a digital employee (v0.1.72, Amgad 15 Dec 2026): the tool only ASKS. A call is
 * dialled only when the person approves that one request, and only while an administrator allows
 * outgoing calls.
 */
import { describe, expect, test } from "bun:test";
import type { ApprovalInput, ApprovalRecord } from "../src/approvals/store";
import type { AuditEventInput } from "../src/audit";
import {
  DIAL_REFUSALS,
  greekNumber,
  OUTGOING_NOT_ALLOWED,
  PHONE_CALL_KIND,
  phoneCallExecutor,
  phoneCallTools,
} from "../src/phone-line/call-tool";
import { REFUSAL_MARKER } from "../src/plugins/tools";

function harness(allowed = true) {
  const asked: ApprovalInput[] = [];
  const events: AuditEventInput[] = [];
  const dialled: Record<string, unknown>[] = [];
  const dialer = {
    allowed,
    outgoingAllowed: async () => dialer.allowed,
    dial: async (input: Record<string, unknown>) => {
      dialled.push(input);
      return dialer.answer;
    },
    answer: { ok: true, callId: `CA${"9".repeat(32)}` } as
      | { ok: true; callId: string }
      | { ok: false; reason: string },
  };
  const approvals = {
    request: async (input: ApprovalInput) => {
      asked.push(input);
      return { id: "apr_1", ...input } as unknown as ApprovalRecord;
    },
  };
  const auditStore = {
    insert: async (event: AuditEventInput) => void events.push(event),
  };
  const tools = () =>
    phoneCallTools({
      dialer,
      approvals,
      auditStore,
      botId: "agent-1",
      actorId: "owner-1",
    });
  return { asked, events, dialled, dialer, tools };
}

const record = (payload: unknown): ApprovalRecord =>
  ({
    id: "apr_1",
    ownerUserId: "owner-1",
    requestedByAgentId: "agent-1",
    kind: PHONE_CALL_KIND,
    payload,
  }) as ApprovalRecord;

describe("phone_place_call", () => {
  test("is not offered while an administrator has not allowed outgoing calls", async () => {
    const t = harness(false);
    expect(await t.tools()).toEqual([]);
  });

  test("asks the person, showing the number and the purpose, and dials nothing", async () => {
    const t = harness();
    const [tool] = await t.tools();
    expect(tool?.name).toBe("phone_place_call");
    const answer = await tool?.execute({
      number: "210 765 4321",
      purpose: "Confirm Mrs Papadopoulou's appointment on Friday at 10:00",
    });
    expect(answer).not.toStartWith(REFUSAL_MARKER);
    expect(answer).toContain("approve");
    expect(t.dialled).toEqual([]);
    expect(t.asked).toHaveLength(1);
    expect(t.asked[0]).toMatchObject({
      kind: PHONE_CALL_KIND,
      ownerUserId: "owner-1",
      requestedByAgentId: "agent-1",
      payload: {
        number: "+302107654321",
        purpose: "Confirm Mrs Papadopoulou's appointment on Friday at 10:00",
      },
    });
    expect(t.asked[0]?.summary).toContain("+302107654321");
    expect(t.asked[0]?.summary).toContain("appointment on Friday");
    expect(t.events.map((e) => e.eventType)).toEqual([
      "phone.outgoing_requested",
    ]);
  });

  test("refuses premium-rate, short and foreign numbers, and a call without a purpose", async () => {
    const t = harness();
    const [tool] = await t.tools();
    for (const number of ["+30901234567", "1234", "+447700900000", "abc"]) {
      expect(
        await tool?.execute({ number, purpose: "Ask about the order" }),
      ).toStartWith(REFUSAL_MARKER);
    }
    expect(
      await tool?.execute({ number: "+306912345678", purpose: "  " }),
    ).toStartWith(REFUSAL_MARKER);
    expect(t.asked).toEqual([]);
  });
});

describe("approving a phone call", () => {
  test("dials the number for the employee that asked, with its purpose", async () => {
    const t = harness();
    const text = await phoneCallExecutor(t.dialer)(
      record({ number: "+306912345678", purpose: "Confirm the delivery" }),
    );
    expect(text).toContain("+306912345678");
    expect(t.dialled).toEqual([
      {
        to: "+306912345678",
        purpose: "Confirm the delivery",
        agentId: "agent-1",
        ownerUserId: "owner-1",
        approvalId: "apr_1",
      },
    ]);
  });

  test("dials nothing once outgoing calls were switched off, or for a number it would refuse", async () => {
    const t = harness(false);
    await expect(
      phoneCallExecutor(t.dialer)(
        record({ number: "+306912345678", purpose: "Confirm" }),
      ),
    ).rejects.toThrow();
    t.dialer.allowed = true;
    await expect(
      phoneCallExecutor(t.dialer)(
        record({ number: "+30901234567", purpose: "Confirm" }),
      ),
    ).rejects.toThrow();
    expect(t.dialled).toEqual([]);
  });

  test("says why when the relay does not dial", async () => {
    const t = harness();
    t.dialer.answer = { ok: false, reason: "balance" };
    await expect(
      phoneCallExecutor(t.dialer)(
        record({ number: "+306912345678", purpose: "Confirm" }),
      ),
    ).rejects.toThrow(/balance/i);
  });

  test("only Greek landlines and mobiles are numbers it calls", () => {
    expect(greekNumber("+30 210 765 4321")).toBe("+302107654321");
    expect(greekNumber("6912345678")).toBe("+306912345678");
    expect(greekNumber("0030 6912345678")).toBe("+306912345678");
    expect(greekNumber("+30 901 234 567")).toBeNull();
    expect(greekNumber("+30 800 123 4567")).toBeNull();
    expect(greekNumber("112")).toBeNull();
  });
});

describe("a refusal names the real place (Amgad's test, 15 Dec 2026, #53)", () => {
  // An employee passes a refusal on as it is: "Settings, then Phone line" is no page of the app.
  const PLACE = "Settings, then Connect your Data, then Phone line";

  test("outgoing calls switched off", async () => {
    const t = harness(false);
    await expect(
      phoneCallExecutor(t.dialer)(
        record({ number: "+306912345678", purpose: "Confirm" }),
      ),
    ).rejects.toThrow(
      `Outgoing calls are switched off. An administrator allows them with "Allow outgoing calls" under ${PLACE}.`,
    );
    expect(OUTGOING_NOT_ALLOWED).toBe(
      `Outgoing calls are not allowed here. An administrator allows them with "Allow outgoing calls" under ${PLACE}.`,
    );
  });

  test("a balance that cannot pay", () => {
    expect(DIAL_REFUSALS.balance).toBe(
      `The phone balance cannot pay for a call. An administrator adds phone time under ${PLACE}.`,
    );
  });
});
