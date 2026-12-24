import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { createAccountStore } from "../src/accounts/store";
import { createAgentProfileStore } from "../src/agents/profile-store";
import type { AgentActor } from "../src/agents/profile-types";
import {
  createAgentUsage,
  createAgentUsageRoutes,
  periodStarts,
} from "../src/agents/usage";
import type { AppVariables } from "../src/auth/guards";
import { createCloudMeter } from "../src/cloud/meter";
import { createDatabase } from "../src/db/client";
import {
  agentProfiles,
  agents,
  tenantMemberships,
  tenants,
  users,
} from "../src/db/schema";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * How much one digital employee has worked, for the people who may see it.
 *
 * Read from the record of runs the server already keeps. What matters: the figures are right, a person
 * who cannot see the employee is told nothing (not even that it exists), and an employee that several
 * customers share never shows one of them what another did with it.
 */

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const accounts = createAccountStore(database, { billingMode: "subscriptions" });
const profiles = createAgentProfileStore(
  database,
  undefined,
  undefined,
  accounts,
);
const meter = createCloudMeter(database);
/** A Wednesday. In Athens the week began on Monday 14 December, at 22:00 UTC on the 13th. */
const NOW = new Date("2026-12-16T12:00:00Z");
const usage = createAgentUsage(database, { now: () => NOW });
const at = (iso: string) => new Date(iso);

const people: string[] = [];
const bots: string[] = [];

async function person(role: AgentActor["role"] = "user") {
  const id = `usage-${randomUUID()}`;
  await database.insert(users).values({ id, email: `${id}@example.test` });
  people.push(id);
  return { actor: { id, role }, tenantId: await accounts.ensureTenant(id) };
}

/** An employee of one person's account, or (owner null) the platform's, offered to every account. */
async function employee(
  owner: { actor: AgentActor; tenantId: string } | null,
  visibility: "public" | "private" = "private",
) {
  const id = `usage-bot-${randomUUID()}`;
  await database
    .insert(agents)
    .values({ id, name: id, type: "built_in", configuration: {} });
  await database.insert(agentProfiles).values({
    agentId: id,
    title: "Sales",
    roleDescription: "Sells.",
    avatarSeed: id,
    visibility,
    ownerUserId: owner?.actor.id ?? null,
    tenantId: owner?.tenantId ?? null,
  });
  bots.push(id);
  return id;
}

async function worked(
  tenantId: string,
  botId: string,
  from: string,
  until: string,
) {
  const runId = randomUUID();
  await meter.runStarted({ tenantId, botId, runId, at: at(from) });
  await meter.runEnded(runId, at(until));
}

afterEach(async () => {
  const own = people.splice(0);
  if (bots.length > 0)
    await database.delete(agents).where(inArray(agents.id, bots.splice(0)));
  for (const id of own) {
    const rows = await database
      .select({ tenantId: tenantMemberships.tenantId })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.userId, id));
    await database.delete(users).where(eq(users.id, id));
    for (const row of rows)
      await database.delete(tenants).where(eq(tenants.id, row.tenantId));
  }
});
afterAll(async () => {
  await database.$client.close();
});

const ask = (who: { actor: AgentActor }, botId: string, query = "") => {
  const requireUser: MiddlewareHandler<{ Variables: AppVariables }> = async (
    context,
    next,
  ) => {
    context.set("actor", {
      ...who.actor,
      email: `${who.actor.id}@example.test`,
    });
    await next();
  };
  return new Hono()
    .route(
      "/api/agents/:agentId/usage",
      createAgentUsageRoutes({ usage, profiles, accounts, requireUser }),
    )
    .request(`/api/agents/${botId}/usage${query}`);
};

const NOTHING = { runs: 0, workingSeconds: 0 };

describe("when a week and a month begin", () => {
  test("on Monday and on the 1st, at midnight where the person is", () => {
    expect(periodStarts(NOW, "Europe/Athens")).toEqual({
      week: at("2026-12-13T22:00:00Z"),
      month: at("2026-11-30T22:00:00Z"),
    });
    expect(periodStarts(NOW, "UTC")).toEqual({
      week: at("2026-12-14T00:00:00Z"),
      month: at("2026-12-01T00:00:00Z"),
    });
  });

  test("a Sunday is the end of its week, and a change of the clocks is counted", () => {
    // Athens moved to summer time on Sunday 28 March 2027 at 03:00.
    expect(periodStarts(at("2027-03-28T12:00:00Z"), "Europe/Athens")).toEqual({
      week: at("2027-03-21T22:00:00Z"),
      month: at("2027-02-28T22:00:00Z"),
    });
    expect(
      periodStarts(at("2027-03-29T12:00:00Z"), "Europe/Athens").week,
    ).toEqual(at("2027-03-28T21:00:00Z"));
  });

  test("a time zone nobody knows is UTC", () => {
    expect(periodStarts(NOW, "Mars/Olympus")).toEqual(periodStarts(NOW, "UTC"));
  });
});

describe("what one employee did", () => {
  test("counts its runs and the time it worked, this week and this month", async () => {
    const ann = await person();
    const bot = await employee(ann);
    // Before the month, in the month before the week, and twice in the week.
    await worked(
      ann.tenantId,
      bot,
      "2026-11-20T10:00:00Z",
      "2026-11-20T11:00:00Z",
    );
    await worked(
      ann.tenantId,
      bot,
      "2026-12-03T10:00:00Z",
      "2026-12-03T10:10:00Z",
    );
    await worked(
      ann.tenantId,
      bot,
      "2026-12-15T10:00:00Z",
      "2026-12-15T10:02:00Z",
    );
    await worked(
      ann.tenantId,
      bot,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:03:00Z",
    );

    const response = await ask(ann, bot, "?tz=Europe/Athens");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      usage: {
        week: { runs: 2, workingSeconds: 5 * 60 },
        month: { runs: 3, workingSeconds: 15 * 60 },
      },
    });
  });

  test("two conversations at once are two runs and one stretch of time", async () => {
    const ann = await person();
    const bot = await employee(ann);
    await worked(
      ann.tenantId,
      bot,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:10:00Z",
    );
    await worked(
      ann.tenantId,
      bot,
      "2026-12-16T10:05:00Z",
      "2026-12-16T10:15:00Z",
    );
    const { usage: read } = await (await ask(ann, bot)).json();
    expect(read.week).toEqual({ runs: 2, workingSeconds: 15 * 60 });
  });

  test("a run still going counts for as long as it was last seen working", async () => {
    const ann = await person();
    const bot = await employee(ann);
    const runId = randomUUID();
    await meter.runStarted({
      tenantId: ann.tenantId,
      botId: bot,
      runId,
      at: at("2026-12-16T11:00:00Z"),
    });
    await meter.runSeen(runId, at("2026-12-16T11:04:00Z"));
    const { usage: read } = await (await ask(ann, bot)).json();
    expect(read.week).toEqual({ runs: 1, workingSeconds: 4 * 60 });
  });

  test("its computer being on is not the employee working", async () => {
    const ann = await person();
    const bot = await employee(ann);
    await meter.computerSeen({
      tenantId: ann.tenantId,
      botId: bot,
      at: at("2026-12-16T08:00:00Z"),
    });
    await meter.computerStopped(bot, at("2026-12-16T10:00:00Z"));
    const { usage: read } = await (await ask(ann, bot)).json();
    expect(read).toEqual({ week: NOTHING, month: NOTHING });
  });

  test("another employee's work is not this one's", async () => {
    const ann = await person();
    const [sales, support] = [await employee(ann), await employee(ann)];
    await worked(
      ann.tenantId,
      support,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:10:00Z",
    );
    const { usage: read } = await (await ask(ann, sales)).json();
    expect(read).toEqual({ week: NOTHING, month: NOTHING });
  });
});

describe("who may read it", () => {
  test("a person who cannot see the employee gets what a missing one gets", async () => {
    const ann = await person();
    const bot = await employee(ann, "public");
    await worked(
      ann.tenantId,
      bot,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:10:00Z",
    );
    const bob = await person();
    const refused = await ask(bob, bot);
    const missing = await ask(bob, "no-such-employee");
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(await missing.text());
  });

  test("on an employee every customer has, each account sees only its own use", async () => {
    const [ann, bob] = [await person(), await person()];
    const shared = await employee(null, "public");
    await worked(
      ann.tenantId,
      shared,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:10:00Z",
    );
    expect((await (await ask(ann, shared)).json()).usage.week.runs).toBe(1);
    expect((await (await ask(bob, shared)).json()).usage).toEqual({
      week: NOTHING,
      month: NOTHING,
    });
  });

  test("an administrator reads a customer's employee against that customer's account", async () => {
    const ann = await person();
    const bot = await employee(ann);
    await worked(
      ann.tenantId,
      bot,
      "2026-12-16T10:00:00Z",
      "2026-12-16T10:10:00Z",
    );
    const staff = await person("admin");
    expect((await (await ask(staff, bot)).json()).usage.week.runs).toBe(1);
  });
});
