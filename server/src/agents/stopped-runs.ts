/**
 * Runs that were stopped, and what stopping one means.
 *
 * STOP ENDS THE WORK, NOT ONLY THE ANSWER. An employee at an endpoint runs its own loop in its own
 * process. Stop used to end the reading of its answer and nothing else, so the employee carried on out
 * of sight: it saved a memory, and it asked a colleague for work the person had just called off.
 * Whether an engine notices is up to the engine, and some are not BlackArk's. What an employee may
 * still do is decided here: a run that was stopped is written down, and every tool call it makes
 * afterwards is refused.
 *
 * HOW STOP ARRIVES. The button sends a request over the conversation's own connection; the hub passes
 * it to the server that is running the turn, and the runtime there calls `abortRun` on the agent. A
 * browser that reloads or loses the network sends no such request and the server goes on reading, so
 * neither stops anything. {@link StoppableAgent} is where `abortRun` becomes a stopped run.
 */
import {
  AbstractAgent,
  type BaseEvent,
  EventType,
  type RunAgentInput,
} from "@ag-ui/client";
import { eq, lt, sql } from "drizzle-orm";
import {
  defer,
  EMPTY,
  finalize,
  type Observable,
  Subject,
  takeUntil,
  tap,
} from "rxjs";
import {
  type AuditInitiator,
  type AuditStore,
  recordAuditEvent,
} from "../audit";
import type { Database } from "../db/client";
import { stoppedRuns } from "../db/schema";
import { type GrantedTool, REFUSAL_MARKER } from "../plugins/tools";
import { RUN_TTL_MS } from "./callback-token";

/**
 * How long a stopped run is remembered: twice as long as its signed statement can be used.
 *
 * After that every call it could make is refused for the statement alone, and the row says nothing.
 */
export const STOPPED_RUN_KEPT_MS = 2 * RUN_TTL_MS;

/** What the employee is told, and what the record of actions says. */
export const STOPPED_RUN_REFUSAL =
  "This run was already stopped, so the call was not made.";

/** Waits between tries at writing a stopped run down, when the database would not take it. */
const RETRY_AFTER_MS = [100, 500, 2_000, 10_000];

export type StoppedRuns = {
  /** From here on this run does nothing more. Returns at once; every server knows a moment later. */
  stop: (runId: string) => void;
  /** Rejects when it cannot be known, and whoever asks makes no call then. */
  isStopped: (runId: string) => Promise<boolean>;
  /** Forget the ones that can no longer matter. */
  purge: () => Promise<void>;
};

/**
 * In the database, so it holds on every server and after a restart; and in this process, so it holds
 * here from the moment Stop arrives, whatever the database is doing.
 */
export function createStoppedRuns(database: Database): StoppedRuns {
  const here = new Map<string, number>();

  const forgetHere = () => {
    const before = Date.now() - STOPPED_RUN_KEPT_MS;
    for (const [runId, at] of here) if (at < before) here.delete(runId);
  };

  const record = async (runId: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await database
          .insert(stoppedRuns)
          .values({ runId })
          .onConflictDoNothing();
        return;
      } catch (error) {
        const wait = RETRY_AFTER_MS[attempt];
        if (wait === undefined) {
          console.error(
            JSON.stringify({
              type: "stopped-run-not-recorded",
              run: runId,
              errorName: (error as Error)?.name,
              note: "This server still refuses the run's tool calls. Another server, or this one after a restart, would not.",
            }),
          );
          return;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, wait).unref?.();
        });
      }
    }
  };

  return {
    stop(runId) {
      if (here.has(runId)) return;
      forgetHere();
      here.set(runId, Date.now());
      void record(runId);
    },

    async isStopped(runId) {
      if (here.has(runId)) return true;
      const [row] = await database
        .select({ runId: stoppedRuns.runId })
        .from(stoppedRuns)
        .where(eq(stoppedRuns.runId, runId))
        .limit(1);
      return row !== undefined;
    },

    async purge() {
      forgetHere();
      await database
        .delete(stoppedRuns)
        .where(
          lt(
            stoppedRuns.stoppedAt,
            sql`now() - make_interval(secs => ${STOPPED_RUN_KEPT_MS / 1000})`,
          ),
        );
    },
  };
}

/** Which call was refused, for the record of actions. */
type RefusedCall = {
  runId: string;
  /** The tool, as the caller named it. */
  tool: string;
  botId: string;
  actorId: string;
  initiator?: AuditInitiator;
};

/**
 * What a call is answered with when its run was stopped, or null when it was not.
 *
 * The one question both doors ask: an employee calling back from its own process, and one whose tools
 * run in this one.
 */
export async function refusalIfStopped(
  stops: Pick<StoppedRuns, "isStopped">,
  auditStore: AuditStore | undefined,
  call: RefusedCall,
): Promise<string | null> {
  if (!(await stops.isStopped(call.runId))) return null;
  if (auditStore) {
    await recordAuditEvent(auditStore, {
      eventType: "mcp.call_rejected",
      targetType: "mcp_tool",
      targetId: call.tool,
      ...(call.initiator ? { initiator: call.initiator } : {}),
      payload: {
        actor: call.actorId,
        bot: call.botId,
        tool: call.tool,
        run: call.runId,
        refusal: "run_stopped",
        reason: STOPPED_RUN_REFUSAL,
      },
    });
  }
  return `${REFUSAL_MARKER} ${STOPPED_RUN_REFUSAL}`;
}

/**
 * Tools that run in this process, each asking first whether its run was stopped.
 *
 * A tool is built before its run exists, so the run is the one the runtime binds it to (`bindRun` in
 * copilot.ts), or `runId` where the tool is made for one run.
 */
export function refuseWhenStopped(
  tools: readonly GrantedTool[],
  options: {
    stops: Pick<StoppedRuns, "isStopped">;
    auditStore?: AuditStore;
    botId: string;
    actorId: string;
    initiator?: AuditInitiator;
    runId?: string;
  },
): GrantedTool[] {
  const { stops, auditStore, runId: only, ...who } = options;
  const unlessStopped = async (
    tool: GrantedTool,
    runId: string | undefined,
    run: () => Promise<string>,
  ) => {
    if (!runId) return run();
    let refusal: string | null;
    try {
      refusal = await refusalIfStopped(stops, auditStore, {
        ...who,
        runId,
        tool: tool.ref,
      });
    } catch {
      return "That tool could not be called.";
    }
    return refusal ?? run();
  };
  return tools.map((tool) =>
    only
      ? {
          ...tool,
          execute: (args) =>
            unlessStopped(tool, only, () => tool.execute(args)),
        }
      : {
          ...tool,
          executeInRun: (args, run) =>
            unlessStopped(tool, run.runId, () =>
              tool.executeInRun
                ? tool.executeInRun(args, run)
                : tool.execute(args),
            ),
        },
  );
}

/**
 * Stands in front of one employee and makes Stop mean it.
 *
 * Around the whole agent, outside the plan's gate, so a person's turn, a routine and a hand-off are
 * all stopped by the same code, and a run still waiting for a free place never starts.
 *
 * A run whose stream ends without saying it finished (the connection to the employee broke, or it went
 * silent and was given up on) is over as well: the person was told it failed, and nobody is left to
 * hear what it does next.
 */
export class StoppableAgent extends AbstractAgent {
  private inner: AbstractAgent;
  private stops: Pick<StoppedRuns, "stop">;
  private active?: { runId: string; stopped: Subject<void> };
  /** Stop can arrive between the runtime taking the run and starting it. */
  private stoppedBeforeStart = false;
  private hasRun = false;

  constructor(inner: AbstractAgent, stops: Pick<StoppedRuns, "stop">) {
    super({ agentId: inner.agentId, description: inner.description });
    this.inner = inner;
    this.stops = stops;
  }

  getCapabilities() {
    return this.inner.getCapabilities?.() ?? Promise.resolve({});
  }

  clone(): StoppableAgent {
    const cloned = super.clone() as StoppableAgent;
    // The base clone copies only its own fields; the runtime clones before every run.
    cloned.inner = this.inner.clone();
    cloned.stops = this.stops;
    cloned.active = undefined;
    cloned.stoppedBeforeStart = false;
    cloned.hasRun = false;
    return cloned;
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    return defer(() => {
      this.hasRun = true;
      if (this.stoppedBeforeStart) {
        this.stoppedBeforeStart = false;
        this.stops.stop(input.runId);
        return EMPTY;
      }
      const active = { runId: input.runId, stopped: new Subject<void>() };
      this.active = active;
      let finished = false;
      return this.inner.run(input).pipe(
        tap((event) => {
          if (event.type === EventType.RUN_FINISHED) finished = true;
        }),
        // Settled here, whatever is inside does with being told to stop.
        takeUntil(active.stopped),
        finalize(() => {
          if (!finished) this.stops.stop(active.runId);
          if (this.active === active) this.active = undefined;
        }),
      );
    });
  }

  abortRun(): void {
    const active = this.active;
    // Written down first: what is told to stop below may take its time, or not listen.
    if (active) this.stops.stop(active.runId);
    else if (!this.hasRun) this.stoppedBeforeStart = true;
    this.inner.abortRun();
    active?.stopped.next();
    super.abortRun();
  }
}
