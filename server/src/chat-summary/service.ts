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
 *  4. only then are those conversations deleted: in the conversation service, and from this database
 *     with their files, spoken conversations, title and last line (`./cleaned-chats`).
 * A routine that reported into one of them goes on in a new, empty chat (`./routine-chats`).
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
import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client";
import {
  agentChatSummaries,
  agents,
  approvals,
  attachments,
  channelAgents,
  channelMemberships,
  channels,
  chatSummaryEpoch,
  intelligenceChannelMappings,
  routineRuns,
  routines,
  voiceSessions,
} from "../db/schema";
import type { ConversationService } from "../privacy/conversations";
import { emptyChats, emptyHiddenChats, startElsewhere } from "./cleaned-chats";
import { bringBackRoutineChats, moveRoutinesToNewChat } from "./routine-chats";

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
  "Keep everything the employee needs later: facts about the person and their business, customer details (names, companies, contact details, orders, amounts, dates), decisions made, standing preferences and rules, promises made, the names of files that were sent, and every open task with its due date.",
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

function inPieces(line: string): string[] {
  const pieces: string[] = [];
  for (let from = 0; from < line.length; from += CHUNK_CHARACTERS)
    pieces.push(line.slice(from, from + CHUNK_CHARACTERS));
  return pieces;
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
    // A line longer than one piece is cut into several, never cut short: all of it is read.
    for (const piece of [
      `--- Conversation ${index + 1} ---`,
      ...lines.flatMap(inPieces),
    ]) {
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
  database: Database | Transaction,
  userId: string,
  agentId: string,
) {
  return await database
    .select({
      channelId: channels.id,
      threadId: intelligenceChannelMappings.threadId,
      lastMessageAt: channels.lastMessageAt,
      createdAt: channels.createdAt,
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
        // One employee only, and one person.
        sql`(select count(*) from ${channelAgents} ca where ca.channel_id = ${channels.id}) = 1`,
        sql`(select count(*) from ${channelMemberships} cm where cm.channel_id = ${channels.id}) = 1`,
      ),
    );
}

/** v0.1.79 wrote this in place of what was read, once the messages themselves were deleted. */
const DELETED = "deleted";
/** After what was read: from here on the messages may be gone already. */
const DELETING = "deleting";

/** So many failures one after the other are the service's or the AI's, not each chat's own. */
const GIVE_UP_AFTER = 3;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What a conversation held when it was read, so that anything added since shows. */
function markOf(messages: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(messages)).digest("hex");
}

/** A chat as it was read, and what notes that on the list of deletes. */
type ReadChat = {
  channelId: string;
  threadId: string;
  messages: unknown[];
  pending: string;
};

export type ChatSummaryService = ReturnType<typeof createChatSummaryService>;

export function createChatSummaryService(dependencies: {
  database: Database;
  conversations: ConversationService;
  model: SummaryModel;
  /** Makes the id of a new chat's thread, so it says which deployment it belongs to. */
  mintThreadId?: () => string;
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
  const mintThreadId = dependencies.mintThreadId ?? (() => crypto.randomUUID());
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
   * Save a summary, only over the one it was made from. The weekly run and the job for hidden chats
   * may be at work for the same employee, in one process or in two, and each deletes what its summary
   * covers: saved over the other's, that would be gone from both places. Throws, and then nothing it
   * covers may be deleted; it is made again later, from the summary that is there now.
   */
  async function saveSummary(
    handle: Database | Transaction,
    userId: string,
    agentId: string,
    madeFrom: string,
    set: Partial<Row>,
  ): Promise<void> {
    const saved = await handle
      .update(agentChatSummaries)
      .set({ ...set, updatedAt: new Date(now()) })
      .where(
        and(
          eq(agentChatSummaries.userId, userId),
          eq(agentChatSummaries.agentId, agentId),
          eq(agentChatSummaries.summary, madeFrom),
        ),
      )
      .returning({ userId: agentChatSummaries.userId });
    if (saved.length === 0)
      throw new Error("The summary changed while a new one was written.");
  }

  /**
   * The person's one-to-one conversations with this employee that nobody has used in the last hour:
   * nothing written, nothing said aloud, no file added and no call going on. A routine at work in one
   * is use too: its answer arrives only at the end. So is a request waiting for the person, or
   * decided in the last hour: the employee answers in that conversation. And so is having just been
   * opened.
   */
  async function conversationsOf(
    userId: string,
    agentId: string,
    handle: Database | Transaction = database,
  ) {
    const quietSince = new Date(now() - ACTIVE_MS);
    const found = (await oneToOneConversations(handle, userId, agentId)).filter(
      (one) =>
        one.createdAt < quietSince &&
        (!one.lastMessageAt || one.lastMessageAt < quietSince),
    );
    if (found.length === 0) return found;
    const ids = found.map((one) => one.channelId);
    const used = new Set(
      (
        await Promise.all([
          handle
            .select({ channelId: voiceSessions.channelId })
            .from(voiceSessions)
            .where(
              and(
                inArray(voiceSessions.channelId, ids),
                gte(voiceSessions.endedAt, quietSince),
              ),
            ),
          handle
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
    const working = new Set(
      (
        await handle
          .select({ channelId: routines.channelId })
          .from(routineRuns)
          .innerJoin(routines, eq(routines.id, routineRuns.routineId))
          .where(
            and(
              eq(routines.agentId, agentId),
              isNull(routineRuns.status),
              gte(routineRuns.startedAt, quietSince),
            ),
          )
      ).map((one) => one.channelId),
    );
    // By thread for a held call, by channel for a card raised in the conversation.
    const asking = new Set(
      (
        await handle
          .select({
            threadId: approvals.threadId,
            channelId: sql<string | null>`${approvals.payload}->>'channelId'`,
          })
          .from(approvals)
          .where(
            and(
              eq(approvals.ownerUserId, userId),
              or(
                and(
                  eq(approvals.status, "pending"),
                  gt(approvals.expiresAt, new Date(now())),
                ),
                and(
                  inArray(approvals.status, ["approved", "rejected", "failed"]),
                  gte(approvals.decidedAt, quietSince),
                ),
              ),
            ),
          )
      ).flatMap((one) => [one.threadId, one.channelId]),
    );
    return found.filter(
      (one) =>
        !used.has(one.channelId) &&
        !callGoingOn(one.channelId) &&
        !working.has(one.channelId) &&
        !asking.has(one.channelId) &&
        !asking.has(one.threadId),
    );
  }

  /** What was said aloud in a conversation: kept here, not in the conversation service. */
  async function spokenIn(channelId: string) {
    const rows = await database
      .select({ transcript: voiceSessions.transcript })
      .from(voiceSessions)
      .where(eq(voiceSessions.channelId, channelId))
      .orderBy(voiceSessions.startedAt, voiceSessions.id);
    return rows.flatMap((one) =>
      one.transcript.entries.map(({ role, text }) => ({ role, content: text })),
    );
  }

  /** The names of the files sent in a conversation, as lines of it. What is in them is not read. */
  async function filesSentIn(channelId: string) {
    const rows = await database
      .select({ name: attachments.name })
      .from(attachments)
      .where(
        and(
          eq(attachments.channelId, channelId),
          isNotNull(attachments.attachedAt),
        ),
      )
      .orderBy(attachments.attachedAt, attachments.id);
    return rows.map((one) => ({
      role: "user",
      content: `(Sent a file: ${one.name})`,
    }));
  }

  /** The files and spoken conversations a chat holds in this database, and when the last one came. */
  async function heldHere(handle: Database | Transaction, channelId: string) {
    const [spoken, files] = [
      await handle
        .select({ id: voiceSessions.id, at: voiceSessions.endedAt })
        .from(voiceSessions)
        .where(eq(voiceSessions.channelId, channelId))
        .orderBy(voiceSessions.id),
      await handle
        .select({ id: attachments.id, at: attachments.createdAt })
        .from(attachments)
        .where(eq(attachments.channelId, channelId))
        .orderBy(attachments.id),
    ];
    const all = [...spoken, ...files];
    return {
      files: files.length,
      empty: all.length === 0,
      mark: markOf(all.map((one) => one.id)),
      newest: Math.max(0, ...all.map((one) => one.at.getTime())),
    };
  }

  /**
   * Whether the last line on record came from a spoken conversation, and nothing was ever typed: the
   * conversation service never held such a chat, so its returning nothing is as it should be.
   */
  async function onlySpokenIn(channelId: string): Promise<boolean> {
    const rows = await database
      .select({
        id: voiceSessions.id,
        after: voiceSessions.anchorMessageId,
        last: channels.lastMessageSourceId,
      })
      .from(voiceSessions)
      .innerJoin(channels, eq(channels.id, voiceSessions.channelId))
      .where(eq(voiceSessions.channelId, channelId));
    return (
      rows.every((one) => one.after === null) &&
      rows.some((one) => one.last === `voice:${one.id}`)
    );
  }

  /**
   * Deletes one conversation the saved summary covers: its messages, then the chat with its files and
   * spoken conversations. Only as it was when it was read: used since, or in use now, it is kept, and
   * the next cleanup reads it in full. "emptied": kept, but its messages had been deleted already.
   */
  async function deleteOne(
    current: Row,
    one: { channelId: string; threadId: string },
    entry: string | undefined,
    saveDeleting: (entry: string) => Promise<void>,
  ): Promise<"deleted" | "kept" | "emptied"> {
    const { userId, agentId } = current;
    const { channelId, threadId } = one;
    const [, read, held, state] = entry?.split(" ") ?? [];
    const goneBefore = entry === undefined || read === DELETED;
    if (!goneBefore && !(read && held)) return "kept";
    let messagesGone = goneBefore || state === DELETING;
    const kept = () => (messagesGone ? "emptied" : "kept");
    const outcome = await conversations.exclusively(
      threadId,
      { userId, agentId },
      () =>
        database.transaction(async (transaction) => {
          // Held to the end: a call being saved or a file being added to this chat waits.
          await transaction
            .select({ id: channels.id })
            .from(channels)
            .where(eq(channels.id, channelId))
            .for("update");
          const quiet = async () =>
            (await conversationsOf(userId, agentId, transaction)).find(
              (it) => it.channelId === channelId,
            );
          const messages = await conversations.messages(threadId, userId);
          if (messages.length > 0) messagesGone = false;
          const here = await heldHere(transaction, channelId);
          // Here, and not once for all chats: the ones before this may have taken a while.
          const it = await quiet();
          if (!it) return kept();
          let empty = true;
          if (goneBefore) {
            const since = current.summarisedAt?.getTime() ?? 0;
            if (
              messages.length > 0 ||
              (it.lastMessageAt?.getTime() ?? 0) > since ||
              here.newest > since
            )
              return kept();
            empty = here.empty;
          } else {
            if (here.mark !== held) return kept();
            if (markOf(messages) === read) {
              await saveDeleting(`${threadId} ${read} ${held} ${DELETING}`);
              await conversations.remove(threadId, userId);
              messagesGone = true;
              // Deleting them may have taken a while too, and a call does not wait for the row.
              if (!(await quiet())) return kept();
            } else if (!messagesGone) return kept();
          }
          const [gone] = await transaction
            .update(channels)
            .set({ deletedAt: new Date(now()), updatedAt: new Date(now()) })
            .where(and(eq(channels.id, channelId), isNull(channels.deletedAt)))
            .returning({ id: channels.id });
          // The person deleted it meanwhile: theirs, and it gets no successor.
          if (!gone) return "deleted" as const;
          // Together, so a routine is never without a chat, not even for a moment.
          await moveRoutinesToNewChat(transaction, channelId, mintThreadId);
          if (empty) await emptyChats(transaction, [channelId]);
          return "deleted" as const;
        }),
    );
    return outcome === "busy" ? "kept" : outcome;
  }

  /**
   * Deletes the conversations the saved summary covers, one at a time. One that fails stays on the
   * list for the next run, and the rest go on. Returns the first failure, or null.
   *
   * `pendingThreads` holds "<thread> <messages read> <files and speech read>", and " deleting" after
   * that from the moment its messages are being deleted. "<thread> deleted", with its chat no longer
   * on the list, is a chat that was kept although its messages are gone, because it was used again.
   * Versions before noted less, and what they did not note was not certainly read:
   *  - a thread alone, or without the files and speech: kept, and read again;
   *  - a thread marked "deleted", or a chat without a thread: its messages were read and are gone.
   *    The chat is hidden; anything it still holds is left to `emptyHiddenChats`, which reads first.
   */
  async function finishDeletes(current: Row): Promise<unknown> {
    const { userId, agentId } = current;
    const chats = new Map(
      (await oneToOneConversations(database, userId, agentId)).map((one) => [
        one.channelId,
        one,
      ]),
    );
    const known = new Set([...chats.values()].map((one) => one.threadId));
    const entries = new Map(
      current.pendingThreads.map((entry) => [entry.split(" ")[0] ?? "", entry]),
    );
    const left = new Set(current.pendingChannels);
    const saveProgress = () =>
      save(userId, agentId, {
        pendingThreads: [...entries.values()],
        pendingChannels: [...left],
      });
    let failure: unknown = null;
    let inARow = 0;
    for (const channelId of current.pendingChannels) {
      const one = chats.get(channelId);
      if (!one) {
        left.delete(channelId);
        continue;
      }
      try {
        const outcome = await deleteOne(
          current,
          one,
          entries.get(one.threadId),
          async (entry) => {
            entries.set(one.threadId, entry);
            await saveProgress();
          },
        );
        inARow = 0;
        left.delete(channelId);
        if (outcome === "emptied")
          entries.set(one.threadId, `${one.threadId} ${DELETED}`);
        else entries.delete(one.threadId);
        await saveProgress();
      } catch (error) {
        failure ??= error;
        inARow += 1;
        // To the end of the list, so that the next run begins with the others.
        left.delete(channelId);
        left.add(channelId);
        // The service itself, more likely than each of these chats.
        if (inARow === GIVE_UP_AFTER) break;
      }
    }
    for (const threadId of entries.keys())
      if (!known.has(threadId)) entries.delete(threadId);
    await saveProgress();
    return failure;
  }

  /** The summary so far merged with these pieces. Throws when no model writes one. */
  async function summarise(
    userId: string,
    agentId: string,
    soFar: string,
    chunks: string[],
  ): Promise<string> {
    let summary = soFar;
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
    return summary;
  }

  /** The summary merged with one chat after the other, leaving out the ones the AI does not read. */
  async function summariseEach(
    userId: string,
    agentId: string,
    soFar: string,
    chats: ReadChat[],
  ): Promise<{ summary: string; found: ReadChat[] }> {
    let summary = soFar;
    const found: ReadChat[] = [];
    let inARow = 0;
    for (const chat of chats) {
      try {
        summary = await summarise(
          userId,
          agentId,
          summary,
          transcriptChunks([chat]),
        );
        found.push(chat);
        inARow = 0;
      } catch {
        inARow += 1;
        if (inARow === GIVE_UP_AFTER) break;
      }
    }
    return { summary, found };
  }

  /**
   * All of a chat, typed and spoken, with the names of its files, and the mark of what was read.
   * Null: keep it. `emptied`: the cleanup itself deleted its messages earlier.
   */
  async function readChat(
    userId: string,
    one: { channelId: string; threadId: string; lastMessageAt: Date | null },
    emptied: boolean,
  ): Promise<ReadChat | null> {
    const { channelId, threadId } = one;
    // Noted before it is read: what comes in between makes the two differ, and the chat is kept.
    const here = await heldHere(database, channelId);
    const messages = await conversations.messages(threadId, userId);
    // Something was typed in it, and the service returns nothing: that is a conversation it cannot
    // show, not an empty one. Kept, with whatever was spoken.
    if (
      messages.length === 0 &&
      one.lastMessageAt &&
      !emptied &&
      !(await onlySpokenIn(channelId))
    )
      return null;
    const all = [
      ...messages,
      ...(await spokenIn(channelId)),
      ...(await filesSentIn(channelId)),
    ];
    // Only a file that was never sent: not something the summary could keep.
    if (all.length === 0 && here.files > 0) return null;
    return {
      channelId,
      threadId,
      messages: all,
      pending: `${threadId} ${markOf(messages)} ${here.mark}`,
    };
  }

  /**
   * What was said aloud in a chat an earlier version hid was never read. Writes it into the summary,
   * and returns how to save that together with the delete. Null: not now, so keep the chat.
   */
  async function readSpeech(one: {
    channelId: string;
    userId: string;
    agentId: string;
    mayAsk: boolean;
  }): Promise<((transaction: Transaction) => Promise<void>) | null> {
    const chunks = transcriptChunks([
      { messages: await spokenIn(one.channelId) },
    ]);
    if (chunks.length === 0) return async () => {};
    if (!one.mayAsk) return null;
    const current = await row(one.userId, one.agentId);
    if (!current || !(await isOn(current, one.agentId))) return null;
    let summary: string;
    try {
      summary = await summarise(
        one.userId,
        one.agentId,
        current.summary,
        chunks,
      );
    } catch {
      return null;
    }
    return async (transaction) => {
      await saveSummary(transaction, one.userId, one.agentId, current.summary, {
        summary,
        summaryTokens: Math.ceil(summary.length / 4),
      });
    };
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
      let failure: unknown = null;
      // A delete that failed last time is finished first.
      if (
        current.pendingThreads.length > 0 ||
        current.pendingChannels.length > 0
      ) {
        failure = await finishDeletes(current);
        current = (await row(userId, agentId)) as Row;
      }
      if (onlyFinish) {
        if (failure) throw failure;
        await save(userId, agentId, { lastError: null });
        return "done";
      }
      /** Chats whose messages the cleanup itself deleted: nothing there is as it should be. */
      const emptied = new Set(
        current.pendingThreads
          .map((entry) => entry.split(" "))
          .filter(([, read, , state]) => read === DELETED || state === DELETING)
          .map(([threadId]) => threadId),
      );
      let found: ReadChat[] = [];
      let inARow = 0;
      const chats = startElsewhere(
        (await conversationsOf(userId, agentId)).sort((a, b) =>
          a.channelId < b.channelId ? -1 : 1,
        ),
        now(),
        WEEK_MS,
      );
      for (const one of chats) {
        try {
          const chat = await readChat(userId, one, emptied.has(one.threadId));
          if (chat) found.push(chat);
          inARow = 0;
        } catch (error) {
          failure ??= error;
          inARow += 1;
          // On with the ones that were read; the next run starts from another chat.
          if (inARow === GIVE_UP_AFTER) break;
        }
      }
      if (transcriptChunks(found).length === 0) {
        if (failure) throw failure;
        await save(userId, agentId, {
          summarisedAt: new Date(now()),
          lastError: null,
        });
        return "nothing";
      }
      let summary: string;
      try {
        summary = await summarise(
          userId,
          agentId,
          current.summary,
          transcriptChunks(found),
        );
      } catch (error) {
        // Perhaps one chat the AI will not read. Each on its own, then: the others still go.
        if (found.length === 1) throw error;
        failure ??= error;
        const covered = await summariseEach(
          userId,
          agentId,
          current.summary,
          found,
        );
        if (covered.found.length === 0) throw error;
        ({ summary, found } = covered);
      }
      // Saved first, with what it covers marked for deletion: then, and only then, deleted. What an
      // earlier run could not delete, and this one did not read again, stays on the list.
      const threadsRead = new Set(found.map((one) => one.threadId));
      const channelsRead = new Set(found.map((one) => one.channelId));
      await saveSummary(database, userId, agentId, current.summary, {
        summary,
        summaryTokens: Math.ceil(summary.length / 4),
        summarisedAt: new Date(now()),
        lastError: null,
        pendingThreads: [
          ...found.map((one) => one.pending),
          ...current.pendingThreads.filter(
            (entry) => !threadsRead.has(entry.split(" ")[0] ?? ""),
          ),
        ],
        pendingChannels: [
          ...channelsRead,
          ...current.pendingChannels.filter((id) => !channelsRead.has(id)),
        ],
      });
      failure =
        (await finishDeletes((await row(userId, agentId)) as Row)) ?? failure;
      log({
        type: "chat-summary",
        agentId,
        conversations: found.length,
        summaryTokens: Math.ceil(summary.length / 4),
      });
      if (failure) throw failure;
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

    /** A new chat for the routines (or the one named) an earlier version's cleanup left without. */
    bringBackRoutineChats: (routineId?: string) =>
      bringBackRoutineChats({
        database,
        conversations,
        mintThreadId,
        log,
        ...(routineId === undefined ? {} : { routineId }),
      }),

    /** Empty the chats earlier versions' cleanup only hid. Safe to run again. */
    emptyHiddenChats: () =>
      emptyHiddenChats({ database, conversations, readSpeech, now, log }),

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
