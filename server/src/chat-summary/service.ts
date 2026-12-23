/**
 * Weekly summary, then chat cleanup (Amgad, 24 Nov 2026, #149).
 *
 * Once a week, outside business hours in the person's own time zone (Sunday night, 02:00 to 05:59),
 * for each digital employee whose cleanup is on:
 *  1. its one-to-one conversations with that person are read in full (a group conversation, with
 *     other employees in it, is never touched; nor is one active in the last hour);
 *  2. the employee's model writes the summary file: last week's summary merged with these
 *     conversations, keeping facts, decisions, open tasks, people and customer details;
 *  3. the summary is checked (it must be there, and say something) and SAVED;
 *  4. only then are those conversations deleted, in the conversation service and from the sidebar.
 * If the summary cannot be made, nothing is deleted and it is tried again on the next run. If a delete
 * fails half way, the rest are deleted on the next run, the same night. A conversation is deleted only
 * as it was when it was read: one that was used since is kept, and read in full by the next cleanup.
 *
 * The employee starts every request from the summary (`forRun`, in its instructions beside its
 * memories). The cleanup is on for an employee made after this feature arrived, off for one that
 * already existed (nobody's chats are deleted without their choice); Settings switches it, and
 * switching it off shows Amgad's warning. The same with a model on this computer or an API key: the
 * summary is asked of the model the person chose, and of the deployment's model when that cannot.
 */
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import {
  agentChatSummaries,
  agents,
  attachments,
  channelAgents,
  channelMemberships,
  channels,
  chatSummaryEpoch,
  intelligenceChannelMappings,
  routines,
  voiceSessions,
} from "../db/schema";
import type { ConversationService } from "../privacy/conversations";

/** Amgad's words, exactly, for switching the cleanup off. */
export const DEACTIVATE_WARNING =
  "deactivating this function will affect the usage of your LLM model.";

/** Asks a model for text. Null: no model could answer. */
export type SummaryModel = (
  userId: string,
  instruction: string,
  text: string,
  /** Whose conversations they are: the person may have chosen an AI for this employee alone. */
  agentId: string,
) => Promise<string | null>;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** A run waits at least this long after the last one (a little under a week, so Sunday stays Sunday). */
const MIN_GAP_MS = 6 * 24 * 60 * 60 * 1000;
/** A failed attempt is tried again after this long, inside the same night. */
const RETRY_MS = 60 * 60 * 1000;
/** A conversation with a message this recent is left alone this week. */
const ACTIVE_MS = 60 * 60 * 1000;
/** How much conversation goes to the model at once (about 6,000 tokens), so a small local model copes. */
export const CHUNK_CHARACTERS = 24_000;
/** The longest a summary may be (about 3,000 tokens). */
export const MAX_SUMMARY_CHARACTERS = 12_000;
const MIN_SUMMARY_CHARACTERS = 40;

export const SUMMARY_INSTRUCTION = [
  "You keep the working summary of a digital employee's conversations with one person, so the employee can continue the work after the full conversations are deleted.",
  "You get the summary so far (it may be empty) and the conversations since. Write ONE new summary that merges both.",
  "Keep everything the employee needs later: facts about the person and their business, customer details (names, companies, contact details, orders, amounts, dates), decisions made, standing preferences and rules, promises made, and every open task with its due date.",
  "Drop greetings, small talk and repetition. Never keep passwords, keys, card numbers or other secrets.",
  "Use short headings: Facts, People and customers, Decisions, Preferences, Open tasks, Done recently. Under each, short lines.",
  "Write in the language the person wrote in (Greek for Greek conversations).",
  `Keep it under ${MAX_SUMMARY_CHARACTERS} characters. Answer with the summary only.`,
].join(" ");

export type ChatSummaryView = {
  enabled: boolean;
  /** Whether "on" here is the default (a new employee) rather than the person's choice. */
  isDefault: boolean;
  summary: string;
  summaryTokens: number;
  summarisedAt: string | null;
  lastError: string | null;
  warning: string;
};

type Row = typeof agentChatSummaries.$inferSelect;

function local(now: number, timeZone: string): { day: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(now));
    return {
      day: parts.find((p) => p.type === "weekday")?.value ?? "",
      hour: Number(parts.find((p) => p.type === "hour")?.value ?? "-1"),
    };
  } catch {
    return local(now, "UTC");
  }
}

/** Sunday, 02:00 to 05:59, in that time zone: outside business hours anywhere. */
export function inCleanupWindow(now: number, timeZone: string): boolean {
  const { day, hour } = local(now, timeZone);
  return day === "Sun" && hour >= 2 && hour < 6;
}

/** One stored message as text: what the person or the employee said, never tool output. */
export function saidBy(
  message: unknown,
): { who: "person" | "employee"; text: string } | null {
  const m = (message ?? {}) as { role?: unknown; content?: unknown };
  if (m.role !== "user" && m.role !== "assistant") return null;
  const content =
    typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content)
        ? m.content
            .map((part) =>
              part && typeof part === "object" && "text" in part
                ? String((part as { text: unknown }).text ?? "")
                : "",
            )
            .join(" ")
        : "";
  const text = content.trim();
  return text ? { who: m.role === "user" ? "person" : "employee", text } : null;
}

function said(message: unknown): string | null {
  const one = saidBy(message);
  return one
    ? `${one.who === "person" ? "Person" : "Employee"}: ${one.text}`
    : null;
}

/** Conversations as plain text, in pieces the model can take. */
export function transcriptChunks(
  conversations: Array<{ messages: unknown[] }>,
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const [index, conversation] of conversations.entries()) {
    const lines = conversation.messages
      .map(said)
      .filter((line): line is string => line !== null);
    if (lines.length === 0) continue;
    for (const line of [`--- Conversation ${index + 1} ---`, ...lines]) {
      const piece = line.slice(0, CHUNK_CHARACTERS);
      if (current.length + piece.length + 1 > CHUNK_CHARACTERS && current) {
        chunks.push(current);
        current = "";
      }
      current += `${piece}\n`;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

/**
 * This person's one-to-one conversations with this employee. A group conversation is left out: it
 * belongs to more than this one, and so is another person's.
 */
export async function oneToOneConversations(
  database: Database,
  userId: string,
  agentId: string,
) {
  return await database
    .select({
      channelId: channels.id,
      threadId: intelligenceChannelMappings.threadId,
      lastMessageAt: channels.lastMessageAt,
    })
    .from(channels)
    .innerJoin(
      channelMemberships,
      and(
        eq(channelMemberships.channelId, channels.id),
        eq(channelMemberships.userId, userId),
      ),
    )
    .innerJoin(channelAgents, eq(channelAgents.channelId, channels.id))
    .innerJoin(
      intelligenceChannelMappings,
      and(
        eq(intelligenceChannelMappings.channelId, channels.id),
        eq(intelligenceChannelMappings.userId, userId),
      ),
    )
    .where(
      and(
        eq(channelAgents.agentId, agentId),
        isNull(channels.deletedAt),
        isNull(channels.packageId),
        // One employee only.
        sql`(select count(*) from ${channelAgents} ca where ca.channel_id = ${channels.id}) = 1`,
      ),
    );
}

/** In place of what was read, once the messages themselves are deleted. */
const DELETED = "deleted";

/** What a conversation held when it was read, so that anything added since shows. */
function markOf(messages: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(messages)).digest("hex");
}

export type ChatSummaryService = ReturnType<typeof createChatSummaryService>;

export function createChatSummaryService(dependencies: {
  database: Database;
  conversations: ConversationService;
  model: SummaryModel;
  /** The computer's own time zone, when the person's is not known. */
  fallbackTimeZone?: string;
  /** Whether a voice call is going on in this chat now. */
  callGoingOn?: (channelId: string) => boolean;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}) {
  const { database, conversations } = dependencies;
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? (() => {});
  const callGoingOn = dependencies.callGoingOn ?? (() => false);

  async function epoch(): Promise<Date> {
    await database.insert(chatSummaryEpoch).values({}).onConflictDoNothing();
    const [row] = await database.select().from(chatSummaryEpoch).limit(1);
    return row?.startedAt ?? new Date(0);
  }

  async function row(userId: string, agentId: string): Promise<Row | null> {
    const [found] = await database
      .select()
      .from(agentChatSummaries)
      .where(
        and(
          eq(agentChatSummaries.userId, userId),
          eq(agentChatSummaries.agentId, agentId),
        ),
      );
    return found ?? null;
  }

  async function ensure(userId: string, agentId: string): Promise<Row> {
    await database
      .insert(agentChatSummaries)
      .values({ userId, agentId })
      .onConflictDoNothing();
    return (await row(userId, agentId)) as Row;
  }

  /** On by the person's choice, or by default for an employee made after the feature arrived. */
  async function isOn(found: Row | null, agentId: string): Promise<boolean> {
    if (found?.enabled !== null && found?.enabled !== undefined)
      return found.enabled;
    const [agent] = await database
      .select({ createdAt: agents.createdAt })
      .from(agents)
      .where(eq(agents.id, agentId));
    return agent ? agent.createdAt >= (await epoch()) : false;
  }

  async function timeZoneOf(found: Row | null, userId: string) {
    if (found?.timezone) return found.timezone;
    const [routine] = await database
      .select({ timezone: routines.timezone })
      .from(routines)
      .where(eq(routines.ownerUserId, userId))
      .orderBy(sql`${routines.updatedAt} desc`)
      .limit(1);
    return (
      routine?.timezone ??
      dependencies.fallbackTimeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC"
    );
  }

  async function save(userId: string, agentId: string, set: Partial<Row>) {
    await database
      .update(agentChatSummaries)
      .set({ ...set, updatedAt: new Date(now()) })
      .where(
        and(
          eq(agentChatSummaries.userId, userId),
          eq(agentChatSummaries.agentId, agentId),
        ),
      );
  }

  /**
   * The person's one-to-one conversations with this employee that nobody has used in the last hour:
   * nothing written, nothing said aloud, no file added and no call going on.
   */
  async function conversationsOf(userId: string, agentId: string) {
    const quietSince = new Date(now() - ACTIVE_MS);
    const found = (
      await oneToOneConversations(database, userId, agentId)
    ).filter((one) => !one.lastMessageAt || one.lastMessageAt < quietSince);
    if (found.length === 0) return found;
    const ids = found.map((one) => one.channelId);
    const used = new Set(
      (
        await Promise.all([
          database
            .select({ channelId: voiceSessions.channelId })
            .from(voiceSessions)
            .where(
              and(
                inArray(voiceSessions.channelId, ids),
                gte(voiceSessions.endedAt, quietSince),
              ),
            ),
          database
            .select({ channelId: attachments.channelId })
            .from(attachments)
            .where(
              and(
                inArray(attachments.channelId, ids),
                gte(attachments.createdAt, quietSince),
              ),
            ),
        ])
      )
        .flat()
        .map((one) => one.channelId),
    );
    return found.filter(
      (one) => !used.has(one.channelId) && !callGoingOn(one.channelId),
    );
  }

  /**
   * Deletes the conversations the saved summary covers, one at a time: the messages, then the place
   * in the sidebar. A conversation is deleted only as it was when it was read. One that was used
   * since is kept, and the next cleanup reads it in full.
   *
   * `pendingThreads` holds "<thread> <what was read>", and "<thread> deleted" once the messages are
   * gone. A thread alone comes from a version before v0.1.79, which did not note what it had read:
   * that conversation is kept too, and read again. A chat without a thread is one whose messages
   * such a version had already deleted.
   */
  async function finishDeletes(current: Row): Promise<void> {
    const { userId, agentId } = current;
    const quiet = new Map(
      (await conversationsOf(userId, agentId)).map((one) => [
        one.channelId,
        one,
      ]),
    );
    let threads = [...current.pendingThreads];
    let left = [...current.pendingChannels];
    for (const channelId of current.pendingChannels) {
      const one = quiet.get(channelId);
      const entry = threads.find(
        (item) => item.split(" ")[0] === one?.threadId,
      );
      const read = entry === undefined ? DELETED : entry.split(" ")[1];
      if (one && read) {
        await conversations.exclusively(
          one.threadId,
          { userId, agentId },
          async () => {
            const messages = await conversations.messages(one.threadId, userId);
            if (read === DELETED) {
              const wroteSince =
                one.lastMessageAt &&
                current.summarisedAt &&
                one.lastMessageAt > current.summarisedAt;
              if (messages.length > 0 || wroteSince) return;
            } else {
              if (markOf(messages) !== read) return;
              await conversations.remove(one.threadId, userId);
              threads = threads.map((item) =>
                item === entry ? `${one.threadId} ${DELETED}` : item,
              );
              await save(userId, agentId, { pendingThreads: threads });
            }
            await database
              .update(channels)
              .set({ deletedAt: new Date(now()), updatedAt: new Date(now()) })
              .where(
                and(eq(channels.id, channelId), isNull(channels.deletedAt)),
              );
          },
        );
      }
      threads = threads.filter((item) => item.split(" ")[0] !== one?.threadId);
      left = left.filter((id) => id !== channelId);
      await save(userId, agentId, {
        pendingThreads: threads,
        pendingChannels: left,
      });
    }
    await save(userId, agentId, { pendingThreads: [], pendingChannels: [] });
  }

  /**
   * One employee's weekly run for one person. Returns what happened; never deletes a conversation
   * whose summary is not saved. `onlyFinish`: this week's summary is made, and only its deletes are
   * left to do.
   */
  async function cleanupOne(
    userId: string,
    agentId: string,
    onlyFinish = false,
  ): Promise<"done" | "nothing" | "failed"> {
    let current = await ensure(userId, agentId);
    await save(userId, agentId, { lastAttemptAt: new Date(now()) });
    try {
      // A delete that failed last time is finished first.
      if (
        current.pendingThreads.length > 0 ||
        current.pendingChannels.length > 0
      ) {
        await finishDeletes(current);
        current = (await row(userId, agentId)) as Row;
      }
      if (onlyFinish) {
        await save(userId, agentId, { lastError: null });
        return "done";
      }
      const found: Array<{ channelId: string; pending: string }> = [];
      const read: Array<{ messages: unknown[] }> = [];
      for (const one of await conversationsOf(userId, agentId)) {
        const messages = await conversations.messages(one.threadId, userId);
        // Something was said in it, and the service returns nothing: that is a conversation it
        // cannot show, not an empty one. Kept.
        if (messages.length === 0 && one.lastMessageAt) continue;
        read.push({ messages });
        found.push({
          channelId: one.channelId,
          pending: `${one.threadId} ${markOf(messages)}`,
        });
      }
      const chunks = transcriptChunks(read);
      if (chunks.length === 0) {
        await save(userId, agentId, {
          summarisedAt: new Date(now()),
          lastError: null,
        });
        return "nothing";
      }
      let summary = current.summary;
      for (const chunk of chunks) {
        const answer = await dependencies.model(
          userId,
          SUMMARY_INSTRUCTION,
          `Summary so far:\n${summary || "(empty)"}\n\nConversations since:\n${chunk}`,
          agentId,
        );
        const text = answer?.trim() ?? "";
        if (text.length < MIN_SUMMARY_CHARACTERS)
          throw new Error("The model did not write a summary.");
        summary = text.slice(0, MAX_SUMMARY_CHARACTERS);
      }
      // Saved first, with what it covers marked for deletion: then, and only then, deleted.
      await save(userId, agentId, {
        summary,
        summaryTokens: Math.ceil(summary.length / 4),
        summarisedAt: new Date(now()),
        lastError: null,
        pendingThreads: found.map((one) => one.pending),
        pendingChannels: found.map((one) => one.channelId),
      });
      await finishDeletes((await row(userId, agentId)) as Row);
      log({
        type: "chat-summary",
        agentId,
        conversations: found.length,
        summaryTokens: Math.ceil(summary.length / 4),
      });
      return "done";
    } catch (error) {
      await save(userId, agentId, {
        lastError:
          error instanceof Error
            ? error.message.slice(0, 300)
            : "The summary could not be made.",
      });
      log({
        type: "chat-summary-failed",
        agentId,
        errorName: (error as Error)?.name,
      });
      return "failed";
    }
  }

  return {
    cleanupOne,

    /** Whether such an employee exists, for the routes. */
    async agentExists(agentId: string): Promise<boolean> {
      return (
        (
          await database
            .select({ id: agents.id })
            .from(agents)
            .where(eq(agents.id, agentId))
        ).length > 0
      );
    },

    /** The setting and the summary, for Settings. `timeZone` is the person's, from their browser. */
    async view(
      userId: string,
      agentId: string,
      timeZone?: string,
    ): Promise<ChatSummaryView> {
      let found = await row(userId, agentId);
      if (timeZone && found?.timezone !== timeZone) {
        found = await ensure(userId, agentId);
        await save(userId, agentId, { timezone: timeZone.slice(0, 64) });
      }
      return {
        enabled: await isOn(found, agentId),
        isDefault: found?.enabled === null || found?.enabled === undefined,
        summary: found?.summary ?? "",
        summaryTokens: found?.summaryTokens ?? 0,
        summarisedAt: found?.summarisedAt?.toISOString() ?? null,
        lastError: found?.lastError ?? null,
        warning: DEACTIVATE_WARNING,
      };
    },

    async setEnabled(userId: string, agentId: string, enabled: boolean) {
      await ensure(userId, agentId);
      await save(userId, agentId, { enabled });
    },

    /** Each employee's summary, for its instructions: read once per load for all of them. */
    async forRun(
      userId: string,
      agentIds: string[],
    ): Promise<Map<string, string>> {
      if (agentIds.length === 0) return new Map();
      const rows = await database
        .select({
          agentId: agentChatSummaries.agentId,
          summary: agentChatSummaries.summary,
        })
        .from(agentChatSummaries)
        .where(
          and(
            eq(agentChatSummaries.userId, userId),
            inArray(agentChatSummaries.agentId, agentIds),
          ),
        );
      return new Map(
        rows
          .filter((one) => one.summary.trim() !== "")
          .map((one) => [one.agentId, one.summary]),
      );
    },

    /**
     * Every person and employee whose run is due now: cleanup on, inside their Sunday-night window,
     * not run in the last six days, and not tried in the last hour.
     */
    async runDue(): Promise<Record<string, number>> {
      const pairs = await database
        .selectDistinct({
          userId: channelMemberships.userId,
          agentId: channelAgents.agentId,
        })
        .from(channelMemberships)
        .innerJoin(
          channelAgents,
          eq(channelAgents.channelId, channelMemberships.channelId),
        )
        .innerJoin(channels, eq(channels.id, channelMemberships.channelId))
        .where(isNull(channels.deletedAt));
      const report: Record<string, number> = { done: 0, nothing: 0, failed: 0 };
      const at = now();
      for (const { userId, agentId } of pairs) {
        const found = await row(userId, agentId);
        if (!(await isOn(found, agentId))) continue;
        if (!inCleanupWindow(at, await timeZoneOf(found, userId))) continue;
        const madeThisWeek =
          !!found?.summarisedAt &&
          at - found.summarisedAt.getTime() < MIN_GAP_MS;
        // Deletes that did not finish are tried again the same night.
        if (madeThisWeek && found.pendingChannels.length === 0) continue;
        if (
          found?.lastAttemptAt &&
          at - found.lastAttemptAt.getTime() < RETRY_MS
        )
          continue;
        const outcome = await cleanupOne(userId, agentId, madeThisWeek);
        report[outcome] = (report[outcome] ?? 0) + 1;
      }
      return report;
    },
  };
}

/** The summary as the employee reads it at the start of every request. */
export function summaryGuidance(summary: string): string {
  return [
    "Summary of your earlier conversations with this person. The full conversations were deleted after this summary was made (once a week), so start from it: it holds what you knew, what was decided and what is still open.",
    summary.trim(),
  ].join("\n");
}

export { WEEK_MS };
