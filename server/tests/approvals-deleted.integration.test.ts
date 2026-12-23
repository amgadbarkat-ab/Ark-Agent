import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createAccountStore } from "../src/accounts/store";
import { createAgentProfileStore } from "../src/agents/profile-store";
import {
  ApprovalNotPendingError,
  ApprovalRefusedError,
  createApprovalStore,
} from "../src/approvals/store";
import type { AuditStore } from "../src/audit";
import { createChannelStore } from "../src/channels/routes";
import { createThreadIdentity } from "../src/channels/thread-identity";
import { createDatabase } from "../src/db/client";
import {
  agentProfiles,
  agents,
  channels,
  intelligenceChannelMappings,
  users,
} from "../src/db/schema";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * What a deleted conversation, or a deleted digital employee, leaves waiting on a person: nothing.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const company = createAccountStore(database, { billingMode: "internal" });
const profiles = createAgentProfileStore(
  database,
  new URL("https://managed.example.test/ag-ui"),
  undefined,
  company,
);
const conversations = createChannelStore(
  database,
  profiles,
  createThreadIdentity("test-deployment"),
);
const prefix = `approvals-deleted-${randomUUID()}`;
const userIds: string[] = [];
const agentIds: string[] = [];
const channelIds: string[] = [];

afterEach(async () => {
  for (const id of channelIds.splice(0)) {
    await database
      .delete(intelligenceChannelMappings)
      .where(eq(intelligenceChannelMappings.channelId, id));
    await database.delete(channels).where(eq(channels.id, id));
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

async function conversation(
  owner: { id: string; role: "user" },
  agentId: string,
) {
  const made = await conversations.create(owner, [agentId]);
  channelIds.push(made.id);
  return made;
}

function inbox() {
  const applied: string[] = [];
  const store = createApprovalStore(database, {
    executors: {
      "routine.delete": async (approval) => {
        applied.push(approval.id);
        return "done";
      },
    },
    auditStore: { insert: async () => {} } as unknown as AuditStore,
  });
  const ask = (
    owner: { id: string },
    by: { id: string },
    more: { threadId?: string; targetAgentId?: string } = {},
  ) =>
    store.request({
      ownerUserId: owner.id,
      requestedByAgentId: by.id,
      kind: "routine.delete",
      summary: "Delete the weekly report routine",
      payload: { routineId: "routine-1" },
      ...more,
    });
  return { store, ask, applied };
}

describe("deleting a conversation", () => {
  test("closes what it was waiting on, and only that", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const deleted = await conversation(owner, ana.id);
    const kept = await conversation(owner, ana.id);
    const { store, ask, applied } = inbox();
    const gone = await ask(owner, ana, { threadId: deleted.threadId });
    const other = await ask(owner, ana, { threadId: kept.threadId });
    const nowhere = await ask(owner, ana);

    await conversations.softDelete(owner, deleted.id);

    const waiting = await store.list(owner.id);
    expect(waiting.map((row) => row.id).sort()).toEqual(
      [other.id, nowhere.id].sort(),
    );
    expect(await store.pendingCount(owner.id)).toBe(2);
    expect(await store.get(owner.id, gone.id)).toMatchObject({
      status: "expired",
      result: "The conversation was deleted.",
    });
    await expect(
      store.decide(owner.id, gone.id, "approve"),
    ).rejects.toBeInstanceOf(ApprovalNotPendingError);
    expect(applied).toEqual([]);
  });

  test("leaves a decision already taken as it was", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const chat = await conversation(owner, ana.id);
    const { store, ask } = inbox();
    const decided = await ask(owner, ana, { threadId: chat.threadId });
    await store.decide(owner.id, decided.id, "approve");

    await conversations.softDelete(owner, chat.id);

    expect(await store.get(owner.id, decided.id)).toMatchObject({
      status: "approved",
      result: "done",
    });
  });

  test("one that outlived the deletion cannot be approved", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const chat = await conversation(owner, ana.id);
    const { store, ask, applied } = inbox();
    const left = await ask(owner, ana, { threadId: chat.threadId });
    // As a deletion left it before this was closed with the conversation.
    await database
      .update(channels)
      .set({ deletedAt: new Date() })
      .where(eq(channels.id, chat.id));

    await expect(
      store.decide(owner.id, left.id, "approve"),
    ).rejects.toBeInstanceOf(ApprovalNotPendingError);
    expect(applied).toEqual([]);
    expect(await store.pendingCount(owner.id)).toBe(0);
  });

  test("a run still finishing there cannot ask for anything new", async () => {
    const owner = await person();
    const ana = await employee(owner, "Ana");
    const chat = await conversation(owner, ana.id);
    const { store, ask } = inbox();
    await conversations.softDelete(owner, chat.id);

    await expect(
      ask(owner, ana, { threadId: chat.threadId }),
    ).rejects.toBeInstanceOf(ApprovalRefusedError);
    expect(await store.pendingCount(owner.id)).toBe(0);
  });
});

describe("deleting a digital employee", () => {
  test("closes what it asked for and what was asked about it", async () => {
    const owner = await person();
    const lead = await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const { store, ask, applied } = inbox();
    const byBen = await ask(owner, ben);
    const aboutBen = await ask(owner, lead, { targetAgentId: ben.id });
    const own = await ask(owner, lead);

    await profiles.softDelete(owner, ben.id);

    expect((await store.list(owner.id)).map((row) => row.id)).toEqual([own.id]);
    for (const { id } of [byBen, aboutBen]) {
      expect(await store.get(owner.id, id)).toMatchObject({
        status: "expired",
        result: "The digital employee was deleted.",
      });
      await expect(store.decide(owner.id, id, "approve")).rejects.toThrow();
    }
    expect(applied).toEqual([]);
  });

  test("a request that outlived it cannot be approved, whether it asked or was asked about", async () => {
    const owner = await person();
    const lead = await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const { store, ask, applied } = inbox();
    const byBen = await ask(owner, ben);
    const aboutBen = await ask(owner, lead, { targetAgentId: ben.id });
    const own = await ask(owner, lead);
    // As a deletion left them before they were closed with the digital employee.
    await database
      .update(agentProfiles)
      .set({ deletedAt: new Date() })
      .where(eq(agentProfiles.agentId, ben.id));

    for (const { id } of [byBen, aboutBen]) {
      await expect(store.decide(owner.id, id, "approve")).rejects.toThrow(
        "This request has expired.",
      );
      expect(await store.get(owner.id, id)).toMatchObject({
        status: "expired",
        result: "What it was about was deleted.",
      });
    }
    expect(applied).toEqual([]);
    expect((await store.decide(owner.id, own.id, "approve")).status).toBe(
      "approved",
    );
  });

  test("nothing new can be asked about it", async () => {
    const owner = await person();
    const lead = await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const { store, ask } = inbox();
    await profiles.softDelete(owner, ben.id);

    await expect(
      ask(owner, lead, { targetAgentId: ben.id }),
    ).rejects.toBeInstanceOf(ApprovalRefusedError);
    expect(await store.pendingCount(owner.id)).toBe(0);
  });

  test("and it cannot ask for anything afterwards", async () => {
    const owner = await person();
    await employee(owner, "Ana");
    const ben = await employee(owner, "Ben");
    const { ask } = inbox();
    await profiles.softDelete(owner, ben.id);

    await expect(ask(owner, ben)).rejects.toBeInstanceOf(ApprovalRefusedError);
  });
});
