/**
 * Outgoing calls by a digital employee (v0.1.72; Amgad, 15 Dec 2026: "make it real with outgoing
 * calls").
 *
 * THE TOOL ONLY ASKS. `phone_place_call` puts one request in the person's Requests, showing the
 * number and what the call is for. Nothing is dialled until they approve that one request; the
 * approval's executor then asks BlackArk's relay, which dials, checks the prepaid balance and the
 * limits itself, and charges the call (CLAUDE.md: the paid step runs on BlackArk's side).
 *
 * Offered only while an administrator has allowed outgoing calls (Settings → Phone line), and
 * checked again at the moment of approval: a request can wait, and the switch may be off by then.
 * Only Greek landlines and mobiles; premium-rate, shared-cost, short codes and numbers abroad are
 * refused here and again by the relay.
 *
 * Refusals are sentences the model can say, never throws.
 */
import { z } from "zod";
import type { ApprovalExecutor, ApprovalStore } from "../approvals/store";
import { type AuditStore, recordAuditEvent } from "../audit";
import { type GrantedTool, REFUSAL_MARKER } from "../plugins/tools";
import { phoneCallSummary, soundsLikeMedicalResult } from "./medical-purpose";

export const PHONE_CALL_KIND = "phone.call";
export const PHONE_TOOL_PREFIX = "phone_";

/** What placing a call needs to know, and who it is for. */
export type OutgoingDial = {
  to: string;
  purpose: string;
  agentId: string;
  ownerUserId: string;
  approvalId: string;
};

export type DialOutcome =
  | { ok: true; callId: string }
  | { ok: false; reason: string };

export type OutgoingDialer = {
  /** The add-on is on, an administrator allows outgoing calls, and a line is set up. */
  outgoingAllowed(): Promise<boolean>;
  dial(input: OutgoingDial): Promise<DialOutcome>;
};

/** Where an administrator manages the phone line (#53): passed on as it is, so it must be real. */
const PHONE_LINE_PLACE = "Settings, then Connect your Data, then Phone line";

/** The phone call tool asked for where outgoing calls are not allowed. */
export const OUTGOING_NOT_ALLOWED = `Outgoing calls are not allowed here. An administrator allows them with "Allow outgoing calls" under ${PHONE_LINE_PLACE}.`;

/** Why a call was not dialled, as a sentence for the person who approved it. */
export const DIAL_REFUSALS: Record<string, string> = {
  number:
    "That number cannot be called: only Greek landlines and mobiles, never premium-rate or short numbers.",
  "not-billed": "Outgoing calls are not available on this phone line.",
  unavailable: "Outgoing calls are not available on this phone line yet.",
  unreachable:
    "The phone balance could not be checked just now, so the call was not placed. Try again in a few minutes.",
  balance: `The phone balance cannot pay for a call. An administrator adds phone time under ${PHONE_LINE_PLACE}.`,
  "limit-live":
    "Two outgoing calls are already going. Try again when one ends.",
  "limit-day": "The limit of 50 outgoing calls a day is reached.",
  failed: "The call could not be placed. Try again later.",
  "not-connected":
    "The phone line is not connected right now, so the call was not placed.",
  "no-answer-from-relay":
    "The phone line did not answer in time, so the call was not placed.",
};

/**
 * A Greek landline (2…) or mobile (69…) in E.164, from how a person writes it, or null. Anything
 * else, including premium-rate (90x), shared-cost (80x), personal (70x) and short numbers, is null.
 */
export function greekNumber(raw: string): string | null {
  let digits = raw.replace(/[\s().-]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (/^(2\d{9}|69\d{8})$/.test(digits)) digits = `+30${digits}`;
  return /^\+30(2\d{9}|69\d{8})$/.test(digits) ? digits : null;
}

const parameters = z.object({
  number: z
    .string()
    .describe(
      "The Greek landline or mobile number to call, for example +30 210 123 4567",
    ),
  purpose: z
    .string()
    .describe(
      "What the call is for, in one sentence. The person reads it before they approve, and you say it at the start of the call. Never a medical result",
    ),
});

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export async function phoneCallTools(options: {
  dialer: Pick<OutgoingDialer, "outgoingAllowed">;
  approvals: Pick<ApprovalStore, "request">;
  auditStore?: AuditStore;
  botId: string;
  actorId: string;
}): Promise<GrantedTool[]> {
  const { dialer, approvals, auditStore, botId, actorId } = options;
  if (!(await dialer.outgoingAllowed().catch(() => false))) return [];
  const ask = async (
    args: unknown,
    run: { runId?: string; threadId?: string } = {},
  ) => {
    const parsed = parameters.safeParse(args);
    if (!parsed.success)
      return `${REFUSAL_MARKER} Give the number to call and what the call is for.`;
    const number = greekNumber(parsed.data.number);
    if (!number)
      return `${REFUSAL_MARKER} ${DIAL_REFUSALS.number} Ask the person for another number.`;
    const purpose = oneLine(parsed.data.purpose).slice(0, 300);
    if (!purpose)
      return `${REFUSAL_MARKER} Say in one sentence what the call is for.`;
    try {
      const record = await approvals.request({
        ownerUserId: actorId,
        requestedByAgentId: botId,
        kind: PHONE_CALL_KIND,
        summary: phoneCallSummary(number, purpose),
        payload: { number, purpose },
        ...(run.threadId ? { threadId: run.threadId } : {}),
        ...(run.runId ? { runId: run.runId } : {}),
      });
      if (auditStore)
        await recordAuditEvent(auditStore, {
          eventType: "phone.outgoing_requested",
          targetType: "approval",
          targetId: record.id,
          actorUserId: actorId,
          // Never the number in the trail; the request itself shows it to the person.
          payload: { bot: botId },
        });
    } catch (error) {
      return `${REFUSAL_MARKER} ${error instanceof Error ? error.message : "The request could not be made."}`;
    }
    const waiting =
      "Asked the person. Nothing is dialled until they approve this call in Requests. Tell them it is waiting for their approval, and do not say the call was made.";
    return soundsLikeMedicalResult(purpose)
      ? `${waiting} What it is for looks like a medical result, so it will not be said on the call: the call only asks them to phone the business. Tell the person that too.`
      : waiting;
  };
  return [
    {
      name: "phone_place_call",
      ref: "phone/place_call",
      description:
        "Ask the person to approve one outgoing phone call from the business's phone line. Give the number and what the call is for. Nothing is dialled until they approve it. Never for a sales call.",
      parameters,
      execute: (args) => ask(args),
      executeInRun: (args, run) => ask(args, run),
    },
  ];
}

/** Approving a `phone.call` request: checked again, then the relay is asked to dial. */
export function phoneCallExecutor(dialer: OutgoingDialer): ApprovalExecutor {
  return async (approval) => {
    if (!(await dialer.outgoingAllowed()))
      throw new Error(
        `Outgoing calls are switched off. An administrator allows them with "Allow outgoing calls" under ${PHONE_LINE_PLACE}.`,
      );
    const payload = (approval.payload ?? {}) as Record<string, unknown>;
    const number =
      typeof payload.number === "string" ? greekNumber(payload.number) : null;
    if (!number) throw new Error(DIAL_REFUSALS.number);
    const purpose =
      typeof payload.purpose === "string"
        ? oneLine(payload.purpose).slice(0, 300)
        : "";
    if (!purpose)
      throw new Error("The request does not say what the call is for.");
    const outcome = await dialer.dial({
      to: number,
      purpose,
      agentId: approval.requestedByAgentId,
      ownerUserId: approval.ownerUserId,
      approvalId: approval.id,
    });
    if (!outcome.ok)
      throw new Error(DIAL_REFUSALS[outcome.reason] ?? DIAL_REFUSALS.failed);
    return `Calling ${number} now.`;
  };
}
