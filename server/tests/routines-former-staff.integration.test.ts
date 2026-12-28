import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/client";
import {
  agents,
  revokedAccess,
  routineRuns,
  routines,
  teamMembers,
  users,
} from "../src/db/schema";
import { createPeopleStore } from "../src/people/store";
import { createRoutineStore } from "../src/routines/store";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/** A routine works only for somebody who may still use this ArkAgent. */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const store = createRoutineStore(database);
const people = createPeopleStore(database, []);
const prefix = `former-staff-${randomUUID()}`;
const made: { userId: string; agentId: string; email: string }[] = [];

afterEach(async () => {
  for (const { userId, agentId, email } of made.splice(0)) {
    await database.delete(routines).where(eq(routines.ownerUserId, userId));
    await database.delete(agents).where(eq(agents.id, agentId));
    await database.delete(users).where(eq(users.id, userId));
    await database
      .delete(revokedAccess)
      .where(eq(revokedAccess.email, email.toLowerCase()));
  }
});

afterAll(async () => {
  await database.$client.close();
});

/** Somebody with one routine that was due a minute ago, before every other row in the table. */
async function personWithDueRoutine() {
  const userId = `${prefix}-${randomUUID()}`;
  // Mixed case on purpose: an address is kept as the provider spelled it.
  const email = `${userId}@Example.test`;
  const agentId = `${userId}-agent`;
  const routineId = `${userId}-routine`;
  made.push({ userId, agentId, email });
  await database.insert(users).values({ id: userId, email, name: "Person" });
  await database.insert(agents).values({
    id: agentId,
    name: "Helper",
    type: "built_in",
    configuration: {},
  });
  await database.insert(routines).values({
    id: routineId,
    ownerUserId: userId,
    agentId,
    channelId: `${userId}-channel`,
    instruction: "Send the daily summary.",
    cron: "0 9 * * *",
    timezone: "UTC",
    enabled: true,
    nextRunAt: new Date("2001-01-01T09:00:00.000Z"),
  });
  return { userId, routineId };
}

async function isDue(routineId: string) {
  return (await store.dueRoutines(1_000)).some(({ id }) => id === routineId);
}

describe("routines of somebody who may no longer use ArkAgent", () => {
  test("are due while the person is here, and not once an administrator removed them", async () => {
    const { userId, routineId } = await personWithDueRoutine();
    expect(await isDue(routineId)).toBe(true);

    await people.revoke(userId, "administrator");

    expect(await isDue(routineId)).toBe(false);
  });

  test("a firing already waiting when the person was removed does not run", async () => {
    const { userId, routineId } = await personWithDueRoutine();
    const { runId } = await store.insertRun(routineId);

    await people.revoke(userId, "administrator");

    expect((await store.routineForFiring(routineId))?.enabled).toBe(false);
    expect(await store.runContext(runId)).toBeNull();
    await database.delete(routineRuns).where(eq(routineRuns.id, runId));
  });

  test("work again when the administrator gives the access back", async () => {
    const { userId, routineId } = await personWithDueRoutine();
    await people.revoke(userId, "administrator");
    await people.restore(userId);

    expect(await isDue(routineId)).toBe(true);
    expect((await store.routineForFiring(routineId))?.enabled).toBe(true);
  });

  for (const status of ["suspended", "removed", "pending_payment"] as const) {
    test(`do not run for a sub-profile that is ${status}`, async () => {
      const { userId, routineId } = await personWithDueRoutine();
      await database
        .insert(teamMembers)
        .values({ userId, kind: "subprofile", status });

      expect(await isDue(routineId)).toBe(false);
      expect((await store.routineForFiring(routineId))?.enabled).toBe(false);
    });
  }

  test("run for an active sub-profile", async () => {
    const { userId, routineId } = await personWithDueRoutine();
    await database
      .insert(teamMembers)
      .values({ userId, kind: "subprofile", status: "active" });

    expect(await isDue(routineId)).toBe(true);
    expect((await store.routineForFiring(routineId))?.enabled).toBe(true);
  });
});
