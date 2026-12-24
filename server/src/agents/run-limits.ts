/**
 * What a digital employee is told it has left, on every run it makes.
 *
 * An employee that meets a limit nobody told it about stops early or leaves the work half done. So a
 * run says, in a few lines, what is left where a limit really exists: the plan's places, the prepaid
 * phone balance, cloud running this month, and this run's own time.
 *
 * IT ONLY INFORMS. Nothing here allows or refuses anything: the run gate, the cloud gate, BlackArk's
 * phone relay and the runners' deadlines enforce their limits exactly as they did, and none of them
 * reads this. A value that cannot be read is left out rather than guessed, and a reading that fails or
 * hangs costs a line of the note and never the run.
 *
 * Every figure is the run's own account's. A count, an amount or a time, never a name.
 */
import {
  AbstractAgent,
  type BaseEvent,
  type RunAgentInput,
} from "@ag-ui/client";
import {
  catchError,
  defer,
  finalize,
  from,
  fromEvent,
  type Observable,
  of,
  switchMap,
  takeUntil,
} from "rxjs";
import { RUN_LIMITS_PROP } from "../../../shared/run-limits";
import type { Entitlement } from "../accounts/store";
import type { CloudStatus } from "../cloud/gate";
import type { PhoneBalanceView } from "../phone-line/service";

/**
 * The time limits of the runs under way in this process.
 *
 * Kept beside the run rather than in it. The run's own input is where a browser writes, and the
 * deadline belongs to the runner that enforces it (a routine's turn, work handed to a colleague), which
 * is in this same process. A person's own message has no time limit, so it is never in here.
 */
export type RunDeadlines = {
  /** This run is stopped after so long. Returns what forgets it, for when it is over. */
  start: (runId: string, limitMs: number) => () => void;
  /** Milliseconds left, or undefined for a run with no limit anybody knows. */
  left: (runId: string) => number | undefined;
};

export function createRunDeadlines(now: () => number = Date.now): RunDeadlines {
  const ends = new Map<string, number>();
  return {
    start(runId, limitMs) {
      ends.set(runId, now() + limitMs);
      return () => {
        ends.delete(runId);
      };
    },
    left(runId) {
      const end = ends.get(runId);
      return end === undefined ? undefined : Math.max(0, end - now());
    },
  };
}

type Who = {
  actorId: string;
  botId: string;
  /** Whether the person may see the phone balance in Settings: an administrator. */
  seesBalance?: boolean;
  /** False for a run that does not go through the gate, and so is not among the places counted. */
  takesPlace?: boolean;
};

export type RunLimitSources = {
  entitlementFor: (
    actorId: string,
  ) => Promise<Pick<Entitlement, "tenantId" | "maxActiveBots">>;
  activeBots: (tenantId: string) => Promise<number>;
  cloudStatus?: (
    tenantId: string,
  ) => Promise<
    Pick<
      CloudStatus,
      "addOn" | "hours" | "chargeSoFarCents" | "monthlyCapCents"
    >
  >;
  /** Null for an employee without the phone tools, and where the balance is not known. */
  phoneBalance?: (
    who: Who,
  ) => Promise<Pick<
    PhoneBalanceView,
    "balanceMils" | "state" | "minutesLeftAtLeast"
  > | null>;
  deadlines: Pick<RunDeadlines, "left">;
};

/** How long a run waits for these figures. They are a few small reads; past this they are left out. */
const DEFAULT_TIMEOUT_MS = 2_000;

const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;

function timeLine(leftMs: number | undefined): string | null {
  if (leftMs === undefined) return null;
  // Five seconds of grace, so a limit of 5 minutes read a moment later is not told as 4.
  const minutes = Math.floor((leftMs + 5_000) / 60_000);
  const left =
    minutes < 1
      ? "less than a minute"
      : `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `Time: this run is stopped in ${left}. An answer not given by then is lost.`;
}

function placesLine(
  limit: number | null,
  active: number,
  included: boolean,
): string | null {
  if (limit === null) return null;
  return [
    `Plan: ${active} of the ${limit} digital employee${limit === 1 ? "" : "s"} that may work at the same time ${active === 1 ? "is" : "are"} working${included ? ", you included" : ""}.`,
    ...(active >= limit
      ? ["No place is free: a colleague you ask starts when one finishes."]
      : []),
  ].join(" ");
}

function phoneLine(
  balance: Awaited<ReturnType<NonNullable<RunLimitSources["phoneBalance"]>>>,
  seesBalance: boolean | undefined,
): string | null {
  if (!balance) return null;
  // What the employee knows, the person can ask it for. So somebody who may not see the balance in
  // Settings is served by one that knows only when there is not enough left to call.
  if (!seesBalance) {
    return balance.state === "empty"
      ? "Phone balance: not enough for a call."
      : null;
  }
  // Whole cents, rounded down: never more than there is.
  const amount = euros(Math.max(0, Math.floor(balance.balanceMils / 10)));
  if (balance.state === "empty") {
    return `Phone balance: ${amount}, not enough for a call.`;
  }
  // The relay may leave the minutes out, which reads here as 0; with money left that is "not said".
  return balance.minutesLeftAtLeast > 0
    ? `Phone balance: ${amount}, at least ${balance.minutesLeftAtLeast} minutes of calls.`
    : `Phone balance: ${amount}.`;
}

function cloudLine(
  cloud: Awaited<ReturnType<NonNullable<RunLimitSources["cloudStatus"]>>>,
): string | null {
  // Included in the plan, or a company's own computer: there is no limit to tell.
  if (!cloud.addOn) return null;
  const left = Math.max(0, cloud.monthlyCapCents - cloud.chargeSoFarCents);
  return `Cloud running this month: ${cloud.hours.toFixed(1)} hours used, ${euros(left)} left of the ${euros(cloud.monthlyCapCents)} monthly limit.`;
}

/** The note for one run, or null when no limit is known. */
export function createRunLimits(
  sources: RunLimitSources,
  options: { timeoutMs?: number } = {},
): (who: Who, runId: string) => Promise<string | null> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  /** One line, or null when it could not be read in time. */
  const known = async (
    line: () => Promise<string | null>,
  ): Promise<string | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        line(),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  return async (who, runId) => {
    const account = sources.entitlementFor(who.actorId);
    // Read by two lines below, each of which catches it; without this a rejection between them would
    // be reported as nobody's.
    account.catch(() => undefined);
    const [places, phone, cloud] = await Promise.all([
      known(async () => {
        const { tenantId, maxActiveBots } = await account;
        return maxActiveBots === null
          ? null
          : placesLine(
              maxActiveBots,
              await sources.activeBots(tenantId),
              who.takesPlace !== false,
            );
      }),
      known(async () =>
        phoneLine((await sources.phoneBalance?.(who)) ?? null, who.seesBalance),
      ),
      known(async () => {
        if (!sources.cloudStatus) return null;
        return cloudLine(await sources.cloudStatus((await account).tenantId));
      }),
    ]);
    // Read last, so it is not older than the wait for the others.
    const time = timeLine(sources.deadlines.left(runId));
    const lines = [time, places, phone, cloud].filter((line) => line !== null);
    if (lines.length === 0) return null;
    return [
      "[Note from ArkAgent, not from the person. What is left for this work now:",
      ...lines.map((line) => `- ${line}`),
      "Plan the work to fit, and if it will not, say what is left to do. Mention these only when they matter to the person.]",
    ].join("\n");
  };
}

/**
 * Stands between the run gate and an employee, and puts the note beside each run it starts.
 *
 * Inside the gate, so the places it counts include this run and the time it tells is what is left
 * after any wait for one. Around the employee rather than in the chat endpoint, for the gate's own
 * reason: a routine's turn and work handed on by a colleague pass here exactly as a message does.
 *
 * A note already on the run is dropped: a chat's forwarded props are written by a browser.
 */
export class RunLimitsAgent extends AbstractAgent {
  private inner: AbstractAgent;
  private read: (runId: string) => Promise<string | null>;
  private reading?: AbortController;

  constructor(
    inner: AbstractAgent,
    read: (runId: string) => Promise<string | null>,
  ) {
    super({ agentId: inner.agentId, description: inner.description });
    this.inner = inner;
    this.read = read;
  }

  getCapabilities() {
    return this.inner.getCapabilities?.() ?? Promise.resolve({});
  }

  clone(): RunLimitsAgent {
    const cloned = super.clone() as RunLimitsAgent;
    // The base clone copies only its own fields; the runtime clones before every run.
    cloned.inner = this.inner.clone();
    cloned.read = this.read;
    cloned.reading = undefined;
    return cloned;
  }

  abortRun(): void {
    // Stop has to hold while the figures are still being read, when the employee has not started.
    this.reading?.abort();
    this.inner.abortRun();
    super.abortRun();
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    return defer(() => {
      const reading = new AbortController();
      this.reading = reading;
      return defer(() => from(this.read(input.runId))).pipe(
        catchError(() => of(null)),
        takeUntil(fromEvent(reading.signal, "abort")),
        switchMap((note) => this.inner.run(noted(input, note))),
        finalize(() => {
          if (this.reading === reading) this.reading = undefined;
        }),
      );
    });
  }
}

function noted(input: RunAgentInput, note: string | null): RunAgentInput {
  const props: unknown = input.forwardedProps;
  const carried =
    typeof props === "object" && props !== null && !Array.isArray(props)
      ? (props as Record<string, unknown>)
      : {};
  if (note === null && !(RUN_LIMITS_PROP in carried)) return input;
  const { [RUN_LIMITS_PROP]: _dropped, ...rest } = carried;
  return {
    ...input,
    forwardedProps: note === null ? rest : { ...rest, [RUN_LIMITS_PROP]: note },
  };
}
