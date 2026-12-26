import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createAccountStore } from "../src/accounts/store";
import { createTeamReach } from "../src/agents/lead-reach";
import { createAgentProfileStore } from "../src/agents/profile-store";
import { createChannelStore } from "../src/channels/routes";
import { createThreadIdentity } from "../src/channels/thread-identity";
import { createDatabase } from "../src/db/client";
import {
  agents,
  channels,
  intelligenceChannelMappings,
  users,
} from "../src/db/schema";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const company = createAccountStore(database, { billingMode: "internal" });
const profiles = createAgentProfileStore(
  database,
  new URL("https://managed.example.test/ag-ui"),
  undefined,
  company,
);
const prefix = `lead-reach-${randomUUID()}`;
const userIds: string[] = [];
const agentIds: string[] = [];

afterEach(async () => {
  for (const userId of userIds) {
    const made = await database
      .select({ id: intelligenceChannelMappings.channelId })
      .from(intelligenceChannelMappings)
      .where(eq(intelligenceChannelMappings.userId, userId));
    for (const row of made) {
      await database
        .delete(intelligenceChannelMappings)
        .where(eq(intelligenceChannelMappings.channelId, row.id));
      await database.delete(channels).where(eq(channels.id, row.id));
    }
  }
  for (const id of agentIds.splice(0)) {
    await database.delete(agents).where(eq(agents.id, id));
  }
  for (const id of userIds.splice(0)) {
    await database.delete(users).where(eq(users.id, id));
  }
});
afterAll(async () => {
  await database.$client.close();
});

async function person() {
  const id = `${prefix}-user-${randomUUID()}`;
  await database
    .insert(users)
    .values({ id, email: `${id}@example.test`, name: "Approvals Test" });
  userIds.push(id);
  await company.ensureTenant(id);
  return { id, role: "user" as const };
}

async function employee(owner: { id: string; role: "user" }, name: string) {
  const made = await profiles.create(owner, {
    name,
    title: "Teammate",
    roleDescription: `${name} works.`,
    visibility: "private",
  });
  agentIds.push(made.id);
  return made;
}

const mayAsk = createTeamReach(database);
const channelStore = createChannelStore(
  database,
  profiles,
  createThreadIdentity("test-deployment"),
);

async function publicEmployee(owner: { id: string; role: "user" }) {
  const made = await profiles.create(owner, {
    name: "Theirs",
    title: "Teammate",
    roleDescription: "Theirs works.",
    visibility: "public",
  });
  agentIds.push(made.id);
  return made;
}

describe("who may ask whom without a grant", () => {
  test("any two employees of the person, in either direction, whoever leads", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const cy = await employee(owner, "Cy");
    expect(ana.primary).toBe(true);
    for (const [from, to] of [
      [ana, ben],
      [ben, ana],
      [ben, cy],
      [cy, ben],
    ] as const) {
      expect(await mayAsk(from.id, to.id, owner.id)).toBe(true);
    }
  });

  test("a room is not needed, and being in one takes nothing away", async () => {
    const owner = await person();
    await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const cy = await employee(owner, "Cy");
    await channelStore.team(owner);
    expect(await mayAsk(ben.id, cy.id, owner.id)).toBe(true);
  });

  test("never across two people, even to a public one, in either direction", async () => {
    const owner = await person();
    const stranger = await person();
    const ana = await employee(owner, "Ana");
    const theirs = await publicEmployee(stranger);
    for (const actor of [owner, stranger]) {
      expect(await mayAsk(ana.id, theirs.id, actor.id)).toBe(false);
      expect(await mayAsk(theirs.id, ana.id, actor.id)).toBe(false);
    }
  });

  test("not when somebody else is using a shared employee: its owner's others stay the owner's", async () => {
    const owner = await person();
    const visitor = await person();
    const shared = await publicEmployee(owner);
    const other = await employee(owner, "Ben");
    expect(await mayAsk(shared.id, other.id, visitor.id)).toBe(false);
    expect(await mayAsk(shared.id, other.id, owner.id)).toBe(true);
  });

  test("not a deleted colleague, from either side", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    await profiles.softDelete(owner, ana.id);
    expect(await mayAsk(ben.id, ana.id, owner.id)).toBe(false);
    expect(await mayAsk(ana.id, ben.id, owner.id)).toBe(false);
  });

  test("not one that is unknown", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    expect(await mayAsk("agent_nope", "agent_nada", owner.id)).toBe(false);
    expect(await mayAsk(ana.id, "agent_nada", owner.id)).toBe(false);
  });
});
