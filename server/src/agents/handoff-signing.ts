import { randomUUID } from "node:crypto";
import { type AuditInitiator, PERSON_INITIATOR } from "../audit";
import {
  limitsOfAssertion,
  mintRunAssertion,
  type RunAssertion,
  type RunLimits,
  readRunAssertion,
} from "./callback-token";
import type { HandoffWork } from "./handoff-runner";

/**
 * The signed run identity for a queued handoff delivery.
 *
 * Kept outside index.ts so tests can exercise the same production boundary without booting the
 * server. The queue already carries the original run context; this function is the single place that
 * turns that queued context into the assertion the addressed Bot receives.
 */
export function handoffDeliveryRunAssertion(
  work: HandoffWork,
  runId: string,
): RunAssertion {
  return {
    botId: work.toBotId,
    actorId: work.actorId,
    runId,
    threadId: work.threadId,
    depth: work.depth,
    ...(work.initiator ? { initiator: work.initiator } : {}),
    ...(work.request ? { request: work.request } : {}),
    ...(work.fanout ? { fanout: true } : {}),
  };
}

export function signHandoffDeliveryRun(
  work: HandoffWork,
  encryptionKey: string,
  runId: string = randomUUID(),
): string {
  return mintRunAssertion(
    handoffDeliveryRunAssertion(work, runId),
    encryptionKey,
  );
}

/**
 * The statement a run sends to an employee at an endpoint, carrying on the limits of the one it
 * arrived with.
 *
 * Only the deployment's own signed statement for the same person counts; anything else is a run a
 * person started, which is depth zero.
 */
export function signContinuedRun(
  run: {
    botId: string;
    actorId: string;
    runId: string;
    threadId?: string;
    initiator?: AuditInitiator;
  },
  handedOn: unknown,
  encryptionKey: string,
): string {
  const from = readRunAssertion(handedOn, encryptionKey);
  const inherited = from?.actorId === run.actorId ? from : undefined;
  return mintRunAssertion(
    {
      ...run,
      initiator: run.initiator ?? PERSON_INITIATOR,
      ...(inherited
        ? {
            depth: inherited.depth ?? 0,
            ...(inherited.request ? { request: inherited.request } : {}),
            ...(inherited.fanout ? { fanout: true } : {}),
          }
        : {}),
    },
    encryptionKey,
  );
}

/**
 * The limits of a run inside this deployment, from the statement it arrived with.
 *
 * None arrived: a person started it, and it is the request. One that does not read, or is for
 * somebody else: nothing is known, which whoever asks reads strictly.
 */
export function limitsOfRun(
  run: { runId?: string; handedOn?: unknown },
  actorId: string,
  encryptionKey: string,
): RunLimits | undefined {
  if (run.handedOn === undefined) {
    return { depth: 0, ...(run.runId ? { request: run.runId } : {}) };
  }
  const from = readRunAssertion(run.handedOn, encryptionKey);
  if (from?.actorId !== actorId) return undefined;
  // The run's own id, as the desk counts it, rather than the statement's.
  return limitsOfAssertion({ ...from, runId: run.runId ?? from.runId });
}
