import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createAgentProfileStore } from "../src/agents/profile-store";
import type { AgentActor } from "../src/agents/profile-types";
import { createAuditStore } from "../src/audit";
import type { AppVariables } from "../src/auth/guards";
import {
  createChannelRoutes,
  createChannelStore,
} from "../src/channels/routes";
import { createThreadIdentity } from "../src/channels/thread-identity";
import { createChatSummaryService } from "../src/chat-summary/service";
import { createDatabase } from "../src/db/client";
import {
  agentChatSummaries,
  agentMemories,
  agentProfiles,
  agents,
  approvals,
  attachments,
  auditEvents,
  channelMemberships,
  channels,
  chatSummaryEpoch,
  intelligenceChannelMappings,
  routineRuns,
  routines,
  users,
  voiceSessions,
} from "../src/db/schema";
import type { ConversationService } from "../src/privacy/conversations";
import { CHAT_DELETED, createRoutineRunner } from "../src/routines/runner";
import { createRoutineStore } from "../src/routines/store";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * A routine and the weekly cleanup, together: the real cleanup, the real routine and channel stores
 * and the real runner, over a real database. Only the conversation service (messages in memory) and
 * the model are stand-ins.
 *
 * Two promises meet here. The messages of a one-to-one chat are deleted once a week, and a routine
 * that is switched on runs. Neither may be kept by breaking the other.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const identity = createThreadIdentity("test-deployment");
const profileStore = createAgentProfileStore(
  database,
  new URL("https://managed.example.test/ag-ui"),
);
const channelStore = createChannelStore(database, profileStore, identity);
const routineStore = createRoutineStore(database);

const madeUsers: string[] = [];
const madeAgents: string[] = [];
afterAll(async () => {
  if (madeUsers.length) {
    const mine = await database
      .select({ id: channelMemberships.channelId })
      .from(channelMemberships)
      .where(inArray(channelMemberships.userId, madeUsers));
    if (mine.length)
      await database.delete(channels).where(
        inArray(
          channels.id,
          mine.map((one) => one.id),
        ),
      );
  }
  if (madeAgents.length) {
    await database
      .delete(agentProfiles)
      .where(inArray(agentProfiles.agentId, madeAgents));
    await database.delete(agents).where(inArray(agents.id, madeAgents));
  }
  if (madeUsers.length)
    await database.delete(users).where(inArray(users.id, madeUsers));
  await database.$client.close();
});

const HOUR = 60 * 60 * 1000;
const SUMMARY =
  "Facts: Maria runs Demo Shop and reads a sales report every morning.";

/** One person, one employee, one chat with something said in it, and a daily routine posting there. */
async function office(options: { routine?: boolean } = {}) {
  const userId = `user-${randomUUID()}`;
  await database
    .insert(users)
    .values({ id: userId, email: `${userId}@example.test`, name: "Maria" });
  madeUsers.push(userId);
  const owner: AgentActor = { id: userId, role: "user" };
  await database.insert(chatSummaryEpoch).values({}).onConflictDoNothing();
  // Every install has actions on record from before its chats: its first sign-in, for one.
  await database.insert(auditEvents).values({
    eventType: "test.signed_in",
    targetType: "user",
    targetId: userId,
    payload: {},
  });
  const profile = await profileStore.create(owner, {
    name: "Front Desk",
    title: "Reception",
    roleDescription: "Answers customers.",
    visibility: "private",
  });
  madeAgents.push(profile.id);
  const chat = await channelStore.create(owner, [profile.id]);
  await database
    .update(channels)
    .set({ createdAt: new Date(Date.now() - 24 * HOUR) })
    .where(eq(channels.id, chat.id));
  await channelStore.recordActivity(owner, chat.id, {
    text: "Secret order 4711",
    agentId: profile.id,
    at: new Date(Date.now() - 2 * HOUR),
  });
  const threads: Record<string, unknown[]> = {
    [chat.threadId]: [
      { id: "1", role: "user", content: "Send me the sales every morning." },
      { id: "2", role: "assistant", content: "Secret order 4711" },
    ],
  };
  const conversations: ConversationService = {
    threads: async () => [],
    messages: async (threadId) => threads[threadId] ?? [],
    remove: async (threadId) => {
      delete threads[threadId];
    },
    exclusively: async (_threadId, _who, work) => await work(),
  };
  const asked: string[] = [];
  const cleanup = createChatSummaryService({
    database,
    conversations,
    model: async (_userId, _instruction, text) => {
      asked.push(text);
      return SUMMARY;
    },
    mintThreadId: identity.mint,
  });
  const routine =
    options.routine === false
      ? null
      : await routineStore.create({
          ownerUserId: userId,
          agentId: profile.id,
          channelId: chat.id,
          instruction: "Prepare the morning sales report.",
          cron: "0 8 * * *",
        });

  const turns: string[] = [];
  const told: { title: string; body: string; url: string }[] = [];
  const runner = createRoutineRunner({
    routineStore,
    channelStore,
    runTurn: async ({ threadId }) => {
      turns.push(threadId);
      return { replyText: "Sales are up." };
    },
    notify: async (_userId, message) => void told.push(message),
    bringBackChat: async (routineId) =>
      void (await cleanup.bringBackRoutineChats(routineId)),
  });
  const fire = async () => {
    const { runId } = await routineStore.insertRun(routine?.id ?? "");
    await runner.run(runId);
    const [row] = await database
      .select({ status: routineRuns.status, error: routineRuns.error })
      .from(routineRuns)
      .where(eq(routineRuns.id, runId));
    return row;
  };
  const shown = async () => (await routineStore.listFor(userId))[0];
  /** The chats the person sees. */
  const chats = async () => (await channelStore.list(owner)).channels;
  const app = new Hono<{ Variables: AppVariables }>();
  const signedIn: MiddlewareHandler<{ Variables: AppVariables }> = async (
    context,
    next,
  ) => {
    context.set("actor", owner as AppVariables["actor"]);
    await next();
  };
  app.route(
    "/api/channels",
    createChannelRoutes(
      channelStore,
      signedIn,
      undefined,
      createAuditStore(database),
    ),
  );
  /** The person presses Delete on a chat, through the real route. */
  const personDeletes = async (channelId: string) => {
    const response = await app.request(`/api/channels/${channelId}`, {
      method: "DELETE",
    });
    expect(response.status).toBe(204);
  };
  /** What v0.1.53 to v0.1.78 left behind: summary written, messages gone, chat hidden, routine on. */
  const oldCleanup = async () => {
    const at = new Date(Date.now() - HOUR);
    await database
      .insert(agentChatSummaries)
      .values({
        userId,
        agentId: profile.id,
        summary: SUMMARY,
        summarisedAt: at,
      })
      .onConflictDoNothing();
    delete threads[chat.threadId];
    await database
      .update(channels)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(channels.id, chat.id));
  };
  return {
    userId,
    agentId: profile.id,
    owner,
    chat,
    threads,
    asked,
    cleanup,
    routine,
    turns,
    told,
    fire,
    shown,
    chats,
    personDeletes,
    oldCleanup,
  };
}

describe("a routine whose chat is cleaned up", () => {
  test("the messages are deleted as promised, and the routine goes on in a new, empty chat", async () => {
    const one = await office();
    expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe("done");

    // The promise about the messages: the conversation, its last line and the chat are gone.
    expect(one.threads).toEqual({});
    const chats = await one.chats();
    expect(chats).toHaveLength(1);
    expect(chats[0]?.id).not.toBe(one.chat.id);
    expect(chats[0]).toMatchObject({
      name: one.chat.name,
      agentIds: [one.agentId],
      lastMessage: null,
      summary: null,
    });
    expect(chats[0]?.threadId).not.toBe(one.chat.threadId);
    expect(identity.owns(chats[0]?.threadId ?? "")).toBe(true);

    // The promise about the routine: it is healthy, and it runs and reports there.
    expect(await one.shown()).toMatchObject({
      enabled: true,
      channelDeleted: false,
      channelId: chats[0]?.id,
    });
    expect((await one.fire())?.status).toBe("succeeded");
    expect(one.turns).toEqual([chats[0]?.threadId ?? ""]);
    expect((await one.chats())[0]?.lastMessage).toBe("Sales are up.");
  });

  test("a chat no routine uses is deleted and not replaced", async () => {
    const one = await office({ routine: false });
    expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe("done");
    expect(await one.chats()).toEqual([]);
  });

  test("two routines in one chat move together, a paused one stays paused, and a pin is kept", async () => {
    const one = await office();
    const second = await routineStore.create({
      ownerUserId: one.userId,
      agentId: one.agentId,
      channelId: one.chat.id,
      instruction: "List the open orders.",
      cron: "0 9 * * *",
    });
    await routineStore.setEnabled(one.userId, second.id, false);
    await channelStore.setPinned(one.owner, one.chat.id, true);
    await one.cleanup.cleanupOne(one.userId, one.agentId);
    const chats = await one.chats();
    expect(chats).toHaveLength(1);
    expect(chats[0]?.pinned).toBe(true);
    const rows = await routineStore.listFor(one.userId);
    expect(rows.map((row) => row.channelId)).toEqual([
      chats[0]?.id ?? "",
      chats[0]?.id ?? "",
    ]);
    expect(rows.find((row) => row.id === second.id)?.enabled).toBe(false);
  });

  test("a chat a routine is working in right now is left for the next run", async () => {
    const one = await office();
    await routineStore.insertRun(one.routine?.id ?? "");
    expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe(
      "nothing",
    );
    expect((await one.chats())[0]?.id).toBe(one.chat.id);
    expect(one.threads[one.chat.threadId]).toHaveLength(2);
  });
});

describe("a routine an earlier version already left without its chat", () => {
  test("recovers by itself, with its next time unchanged and no missed runs made up", async () => {
    const one = await office();
    await one.oldCleanup();
    const before = await one.shown();
    expect(before?.channelDeleted).toBe(true);

    expect(await one.cleanup.bringBackRoutineChats()).toBeGreaterThanOrEqual(1);
    const after = await one.shown();
    expect(after).toMatchObject({ channelDeleted: false, enabled: true });
    expect(after?.nextRunAt).toEqual(before?.nextRunAt as Date);
    expect(one.turns).toEqual([]);
    expect(await one.chats()).toHaveLength(1);

    // Asked again, nothing more is made.
    await one.cleanup.bringBackRoutineChats();
    expect(await one.chats()).toHaveLength(1);
    expect((await one.shown())?.channelId).toBe(after?.channelId as string);
  });

  test("a firing that comes before the recovery brings the chat back itself, and runs once", async () => {
    const one = await office();
    await one.oldCleanup();
    expect((await one.fire())?.status).toBe("succeeded");
    expect(one.turns).toHaveLength(1);
    expect(one.told.map((message) => message.title)).toEqual([
      "A routine finished",
    ]);
  });

  test("two recoveries at once make one chat", async () => {
    const one = await office();
    await one.oldCleanup();
    await Promise.all([
      one.cleanup.bringBackRoutineChats(one.routine?.id),
      one.cleanup.bringBackRoutineChats(one.routine?.id),
    ]);
    expect(await one.chats()).toHaveLength(1);
  });

  test("nothing is brought back while the conversation service cannot be asked", async () => {
    const one = await office();
    await one.oldCleanup();
    const down = createChatSummaryService({
      database,
      conversations: {
        threads: async () => [],
        messages: async () => {
          throw new Error("down");
        },
        remove: async () => {},
        exclusively: async (_threadId, _who, work) => await work(),
      },
      model: async () => SUMMARY,
      mintThreadId: identity.mint,
    });
    expect(await down.bringBackRoutineChats(one.routine?.id)).toBe(0);
    expect(await one.chats()).toEqual([]);
  });
});

describe("a routine whose chat the person deleted", () => {
  test("is not revived; it does not run, and the person is told once", async () => {
    const one = await office();
    // The employee has a weekly summary, as it would: only who deleted the chat tells the two apart.
    await database.insert(agentChatSummaries).values({
      userId: one.userId,
      agentId: one.agentId,
      summary: SUMMARY,
      summarisedAt: new Date(),
    });
    // The messages are gone too, so the record of the person's own delete is what decides.
    delete one.threads[one.chat.threadId];
    await one.personDeletes(one.chat.id);

    expect(await one.fire()).toEqual({
      status: "skipped",
      error: CHAT_DELETED,
    });
    expect(await one.fire()).toEqual({
      status: "skipped",
      error: CHAT_DELETED,
    });
    expect(one.turns).toEqual([]);
    expect(await one.chats()).toEqual([]);
    expect((await one.shown())?.channelDeleted).toBe(true);
    expect(one.told).toHaveLength(1);
    expect(one.told[0]).toMatchObject({
      title: "A routine could not run",
      url: "/routines",
    });
  });

  test("messages still in the conversation service mean the cleanup did not delete it", async () => {
    const one = await office();
    await database.insert(agentChatSummaries).values({
      userId: one.userId,
      agentId: one.agentId,
      summary: SUMMARY,
      summarisedAt: new Date(),
    });
    // No record of who deleted it, as when the record could not be written.
    await channelStore.softDelete(one.owner, one.chat.id);
    await one.cleanup.bringBackRoutineChats(one.routine?.id);
    expect(await one.chats()).toEqual([]);
  });

  test("a replaced chat the person then deletes stays deleted", async () => {
    const one = await office();
    await one.cleanup.cleanupOne(one.userId, one.agentId);
    await one.personDeletes((await one.chats())[0]?.id ?? "");
    await one.cleanup.bringBackRoutineChats();
    expect(await one.chats()).toEqual([]);
    const [mapping] = await database
      .select({ id: intelligenceChannelMappings.channelId })
      .from(intelligenceChannelMappings)
      .innerJoin(
        channels,
        and(
          eq(channels.id, intelligenceChannelMappings.channelId),
          isNull(channels.deletedAt),
        ),
      )
      .innerJoin(routines, eq(routines.channelId, channels.id))
      .where(eq(intelligenceChannelMappings.userId, one.userId));
    expect(mapping).toBeUndefined();
  });
});

/** A file and a spoken conversation in a chat, and a title. Returns the file's id. */
async function fill(
  one: { userId: string; owner: AgentActor },
  channelId: string,
): Promise<string> {
  const [file] = await database
    .insert(attachments)
    .values({
      channelId,
      uploadedBy: one.userId,
      name: "orders.csv",
      mimeType: "text/csv",
      sizeBytes: 4,
      bytes: Buffer.from("4711"),
      attachedAt: new Date(),
      createdAt: new Date(Date.now() - 2 * HOUR),
    })
    .returning({ id: attachments.id });
  const spokenId = randomUUID();
  await database.insert(voiceSessions).values({
    id: spokenId,
    channelId,
    userId: one.userId,
    startedAt: new Date(Date.now() - 3 * HOUR),
    endedAt: new Date(Date.now() - 2 * HOUR),
    durationSeconds: 3600,
    transcript: {
      entries: [{ id: "v1", role: "user", text: "Ring Nikos on Friday." }],
    },
    summary: "Nikos wants a call.",
    summaryStatus: "ready",
  });
  // As the app reports it: the last line on record says it was spoken.
  await channelStore.recordActivity(
    one.owner,
    channelId,
    {
      text: "Voice chat: Nikos wants a call.",
      agentId: null,
      at: new Date(Date.now() - 1.9 * HOUR),
    },
    { id: `voice:${spokenId}` },
  );
  await channelStore.rename(one.owner, channelId, "Order 4711");
  return file?.id ?? "";
}

/** Everything of a chat this database holds. */
async function kept(channelId: string) {
  const [row] = await database
    .select()
    .from(channels)
    .where(eq(channels.id, channelId));
  return {
    text: row && [
      row.description,
      row.summary,
      row.lastMessage,
      row.lastMessageSourceId,
    ],
    files: (
      await database
        .select({ id: attachments.id })
        .from(attachments)
        .where(eq(attachments.channelId, channelId))
    ).map((file) => file.id),
    spoken: (
      await database
        .select({ id: voiceSessions.id })
        .from(voiceSessions)
        .where(eq(voiceSessions.channelId, channelId))
    ).length,
  };
}
const NOTHING = { text: ["", null, null, null], files: [], spoken: 0 };

describe("what the weekly cleanup deletes", () => {
  test("the chat's files, spoken conversations, title and last line go with its messages; the empty row stays", async () => {
    const one = await office();
    await fill(one, one.chat.id);
    expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe("done");
    expect(one.threads).toEqual({});
    expect(await kept(one.chat.id)).toEqual(NOTHING);
    // Nothing is deleted that was not summarised first: what was spoken is in it too.
    expect(one.asked.join("\n")).toContain("Person: Ring Nikos on Friday.");
  });

  test("a chat that was only spoken in is summarised and deleted too", async () => {
    const one = await office({ routine: false });
    await fill(one, one.chat.id);
    one.threads[one.chat.threadId] = [];
    expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe("done");
    expect(one.asked).toHaveLength(1);
    expect(await kept(one.chat.id)).toEqual(NOTHING);
  });

  test("a file a memory or a routine still names stays; other chats are not touched", async () => {
    const one = await office();
    const inMemory = await fill(one, one.chat.id);
    const inRoutine = await fill(one, one.chat.id);
    const inNothing = await fill(one, one.chat.id);
    await database.insert(agentMemories).values({
      id: randomUUID(),
      agentId: one.agentId,
      ownerUserId: one.userId,
      content: `The price list is /api/attachments/${inMemory}`,
    });
    await routineStore.update(one.userId, one.routine?.id ?? "", {
      instruction: `Read /api/attachments/${inRoutine} and report.`,
    });
    const busy = await channelStore.create(one.owner, [one.agentId]);
    await channelStore.recordActivity(one.owner, busy.id, {
      text: "Still talking",
      agentId: null,
      at: new Date(),
    });
    const theirs = await fill(one, busy.id);
    await one.cleanup.cleanupOne(one.userId, one.agentId);
    const after = await kept(one.chat.id);
    expect(after.files.sort()).toEqual([inMemory, inRoutine].sort());
    expect(after.files).not.toContain(inNothing);
    expect(await kept(busy.id)).toMatchObject({ files: [theirs], spoken: 1 });
  });

  test("a chat with a request waiting for the person is left for the next cleanup", async () => {
    for (const where of ["thread", "card"] as const) {
      const one = await office({ routine: false });
      const id = `apr_${randomUUID()}`;
      await database.insert(approvals).values({
        id,
        ownerUserId: one.userId,
        requestedByAgentId: one.agentId,
        kind: where === "thread" ? "tool.call" : "chat.card",
        summary: "Send the offer.",
        payload: where === "card" ? { channelId: one.chat.id } : {},
        expiresAt: new Date(Date.now() + 24 * HOUR),
        ...(where === "thread" ? { threadId: one.chat.threadId } : {}),
      });
      expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe(
        "nothing",
      );
      expect(one.threads[one.chat.threadId]).toHaveLength(2);
      // Just approved: the employee is still answering in it.
      await database
        .update(approvals)
        .set({ status: "approved", decidedAt: new Date() })
        .where(eq(approvals.id, id));
      expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe(
        "nothing",
      );
      // A request that lapsed holds nothing back.
      await database
        .update(approvals)
        .set({
          status: "pending",
          decidedAt: null,
          expiresAt: new Date(Date.now() - HOUR),
        })
        .where(eq(approvals.id, id));
      expect(await one.cleanup.cleanupOne(one.userId, one.agentId)).toBe(
        "done",
      );
    }
  });
});

describe("chats an earlier version's cleanup only hid", () => {
  test("are emptied, once; run again, there is nothing left to do", async () => {
    const one = await office();
    await fill(one, one.chat.id);
    await one.oldCleanup();
    expect((await kept(one.chat.id)).files).toHaveLength(1);

    const first = await one.cleanup.emptyHiddenChats();
    expect(first.finished).toBe(true);
    expect(first.emptied).toBeGreaterThanOrEqual(1);
    expect(await kept(one.chat.id)).toEqual(NOTHING);
    expect(await one.cleanup.emptyHiddenChats()).toMatchObject({ emptied: 0 });
    // The routine still gets its chat back afterwards: the proof does not need the text.
    await one.cleanup.bringBackRoutineChats(one.routine?.id);
    expect(await one.chats()).toHaveLength(1);
  });

  test("goes on where it stopped when the conversation service was down", async () => {
    const one = await office({ routine: false });
    await fill(one, one.chat.id);
    await one.oldCleanup();
    const down = createChatSummaryService({
      database,
      conversations: {
        threads: async () => [],
        messages: async () => {
          throw new Error("down");
        },
        remove: async () => {},
        exclusively: async (_threadId, _who, work) => await work(),
      },
      model: async () => SUMMARY,
    });
    expect(await down.emptyHiddenChats()).toEqual({
      emptied: 0,
      finished: false,
    });
    expect((await kept(one.chat.id)).files).toHaveLength(1);
    expect((await one.cleanup.emptyHiddenChats()).finished).toBe(true);
    expect(await kept(one.chat.id)).toEqual(NOTHING);
  });

  test("a chat the person deleted, or one it cannot be sure about, is not touched", async () => {
    const summarised = async (one: { userId: string; agentId: string }) =>
      await database.insert(agentChatSummaries).values({
        userId: one.userId,
        agentId: one.agentId,
        summary: SUMMARY,
        summarisedAt: new Date(),
      });
    // Each office has its own conversation service here, so each is asked before the next is made.
    const untouched = async (one: Awaited<ReturnType<typeof office>>) => {
      await one.cleanup.emptyHiddenChats();
      expect(await kept(one.chat.id)).toMatchObject({ spoken: 1 });
      expect((await kept(one.chat.id)).files).toHaveLength(1);
    };
    // On record as the person's own delete, with no messages left.
    const byPerson = await office({ routine: false });
    await fill(byPerson, byPerson.chat.id);
    await summarised(byPerson);
    delete byPerson.threads[byPerson.chat.threadId];
    await byPerson.personDeletes(byPerson.chat.id);
    await untouched(byPerson);
    // Deleted before the record of actions begins, so its silence proves nothing.
    const older = await office({ routine: false });
    await fill(older, older.chat.id);
    await older.oldCleanup();
    const [oldest] = await database
      .select({ at: auditEvents.createdAt })
      .from(auditEvents)
      .orderBy(auditEvents.createdAt)
      .limit(1);
    await database
      .update(channels)
      .set({ deletedAt: new Date((oldest?.at.getTime() ?? 0) - HOUR) })
      .where(eq(channels.id, older.chat.id));
    await untouched(older);
    // No record, but its messages are still there.
    const unsure = await office({ routine: false });
    await fill(unsure, unsure.chat.id);
    await summarised(unsure);
    await channelStore.softDelete(unsure.owner, unsure.chat.id);
    await untouched(unsure);
  });
});
