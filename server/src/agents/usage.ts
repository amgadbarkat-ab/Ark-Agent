/**
 * How much one digital employee has been used: its runs and the time it worked, this week and this
 * month.
 *
 * READ, NOT RECORDED. The server already keeps the start and end of every run (`cloud_intervals`, see
 * cloud/meter.ts), in every deployment and for every way a run starts, because the run gate writes it.
 * So there is no new table, and nothing here a customer's data export does not already hold.
 *
 * Counts and times only, and no money. What a model charges for a run is not known on every path (a
 * person's own key, a chat plan, the model on this computer), and part of a bill shown as the bill is
 * worse than none.
 */
import { and, eq, gt, gte, lt, or } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import type { AccountStore } from "../accounts/store";
import type { AppVariables } from "../auth/guards";
import { clip, merge, type Span, seconds } from "../cloud/intervals";
import { spanOf } from "../cloud/meter";
import type { Database } from "../db/client";
import { agentProfiles, cloudIntervals } from "../db/schema";
import type { AgentProfileStore } from "./profile-store";

export type UsagePeriod = {
  /** How many times it started working. One task with several steps can be several runs. */
  runs: number;
  /** Time at least one of its runs was going: two at once are counted once. */
  workingSeconds: number;
};

export type AgentUsageReading = { week: UsagePeriod; month: UsagePeriod };

/** How far a zone is ahead of UTC at an instant, in milliseconds. Throws for a zone nobody knows. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    ) -
    Math.floor(instant / 1000) * 1000
  );
}

/** The start of this week (Monday) and of this month, at midnight in the person's own time zone. */
export function periodStarts(
  now: Date,
  timeZone: string,
): { week: Date; month: Date } {
  let zone = timeZone;
  try {
    offsetAt(now.getTime(), zone);
  } catch {
    zone = "UTC";
  }
  const local = new Date(now.getTime() + offsetAt(now.getTime(), zone));
  const midnight = (day: number) => {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day);
    // Twice, because the clocks may change between the first guess and the midnight it is for.
    const guess = wall - offsetAt(wall, zone);
    return new Date(wall - offsetAt(guess, zone));
  };
  return {
    week: midnight(local.getUTCDate() - ((local.getUTCDay() + 6) % 7)),
    month: midnight(1),
  };
}

export type AgentUsage = {
  read: (input: {
    agentId: string;
    /** The account of the person asking, for an employee that belongs to no account of its own. */
    askingTenantId: string | undefined;
    timeZone: string;
  }) => Promise<AgentUsageReading>;
};

export function createAgentUsage(
  database: Database,
  options: { now?: () => Date } = {},
): AgentUsage {
  const now = options.now ?? (() => new Date());
  return {
    async read({ agentId, askingTenantId, timeZone }) {
      const starts = periodStarts(now(), timeZone);
      const nothing = { runs: 0, workingSeconds: 0 };
      const [owned] = await database
        .select({ tenantId: agentProfiles.tenantId })
        .from(agentProfiles)
        .where(eq(agentProfiles.agentId, agentId))
        .limit(1);
      /*
       * ONE ACCOUNT, ALWAYS. The platform's own employees are offered to every customer under one id,
       * so runs are asked for by account as well as by employee: without it, one customer would read
       * how much all the others use it.
       */
      const tenantId = owned?.tenantId ?? askingTenantId;
      if (!tenantId) return { week: { ...nothing }, month: { ...nothing } };

      const since = starts.week < starts.month ? starts.week : starts.month;
      const rows = await database
        .select({
          startedAt: cloudIntervals.startedAt,
          lastSeenAt: cloudIntervals.lastSeenAt,
          endedAt: cloudIntervals.endedAt,
        })
        .from(cloudIntervals)
        .where(
          and(
            eq(cloudIntervals.tenantId, tenantId),
            eq(cloudIntervals.botId, agentId),
            eq(cloudIntervals.source, "run"),
            lt(cloudIntervals.startedAt, now()),
            or(
              gte(cloudIntervals.startedAt, since),
              gt(cloudIntervals.lastSeenAt, since),
              gt(cloudIntervals.endedAt, since),
            ),
          ),
        );
      const period = (start: Date): UsagePeriod => {
        const window: Span = { start: start.getTime(), end: now().getTime() };
        return {
          runs: rows.filter((row) => row.startedAt >= start).length,
          workingSeconds: Math.round(
            seconds(
              merge(
                rows
                  .map((row) => clip(spanOf(row), window))
                  .filter((span) => span !== null),
              ),
            ),
          ),
        };
      };
      return { week: period(starts.week), month: period(starts.month) };
    },
  };
}

/**
 * Mounted under the employee (`/api/agents/:agentId/usage`).
 *
 * Who may read it is who may see the employee, asked of the same store its page is read from, so the
 * two cannot come to disagree. Anybody else gets what an employee that does not exist gets.
 */
export function createAgentUsageRoutes(options: {
  usage: AgentUsage;
  profiles: Pick<AgentProfileStore, "get">;
  accounts: Pick<AccountStore, "tenantIdForUser">;
  requireUser: MiddlewareHandler<{ Variables: AppVariables }>;
}) {
  const { usage, profiles, accounts, requireUser } = options;
  const routes = new Hono<{ Variables: AppVariables }>();
  routes.get("/", requireUser, async (context) => {
    const { actor } = context.var;
    const agentId = context.req.param("agentId") ?? "";
    const profile = agentId.trim() ? await profiles.get(actor, agentId) : null;
    if (!profile) return context.json({ error: "Agent not found." }, 404);
    return context.json({
      usage: await usage.read({
        agentId,
        askingTenantId: await accounts.tenantIdForUser(actor.id),
        timeZone: context.req.query("tz") ?? "UTC",
      }),
    });
  });
  return routes;
}
