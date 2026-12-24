/**
 * What the weekly cleanup deletes besides the messages, and how to tell its chats from a person's.
 *
 * The privacy notice says a one-to-one conversation is written into the summary each week "and then
 * deleted". The messages live in the conversation service and are removed there. This database holds
 * the rest of a chat, and it goes too: its files, its spoken conversations with their transcripts,
 * its title, description and last line. What stays is the hidden row with its ids and dates, because
 * the record of actions and `./routine-chats` still point to it.
 *
 * Not touched, because they are not the chat's: the employee's summary and memories, files in the
 * business data folder and finished videos, the record of actions, requests already decided, usage
 * and payments, support requests, and training packages the person made.
 */
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  not,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client";
import {
  agentChatSummaries,
  attachments,
  auditEvents,
  channelAgents,
  channelMemberships,
  channels,
  chatSummaryEpoch,
  intelligenceChannelMappings,
  voiceSessions,
} from "../db/schema";
import type { ConversationService } from "../privacy/conversations";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Whether the files sent in a chat are deleted with it. This is the one place that decides it. Set to
 * false, they stay in the database with the hidden chat. The words that say so are in
 * `app/src/components/agents/chat-summary-section.tsx`, `shared/i18n/el/chat-summary.ts` and the
 * changelog.
 */
const DELETE_FILES_WITH_CHAT = true;

/**
 * Whether something the person keeps still names this file, by its id: a memory, a routine, a skill,
 * their instructions, an employee's own description or a request waiting for them. Another chat
 * cannot use it: a file is only ever served in the chat it was attached to (`channels/attachments`).
 */
const usedElsewhere = sql`(
  exists (select 1 from agent_memories x where strpos(x.content, ${attachments.id}::text) > 0)
  or exists (select 1 from routines x where strpos(x.instruction, ${attachments.id}::text) > 0)
  or exists (select 1 from skills x where strpos(x.instructions, ${attachments.id}::text) > 0)
  or exists (select 1 from user_instructions x where strpos(x.instructions, ${attachments.id}::text) > 0)
  or exists (select 1 from agent_profiles x where strpos(x.role_description || ' ' || coalesce(x.persona, ''), ${attachments.id}::text) > 0)
  or exists (select 1 from approvals x where x.status = 'pending' and strpos(x.payload::text, ${attachments.id}::text) > 0)
)`;

/** Empty chats that are already hidden. Safe to repeat; a chat that is still shown is left alone. */
export async function emptyChats(
  transaction: Transaction,
  channelIds: string[],
): Promise<void> {
  if (channelIds.length === 0) return;
  // The row first: it is what a spoken conversation being saved at this moment waits for.
  const hidden = (
    await transaction
      .update(channels)
      .set({
        description: "",
        summary: null,
        summaryAt: null,
        lastMessage: null,
        lastMessageSourceId: null,
        suggestedPrompts: [],
      })
      .where(
        and(inArray(channels.id, channelIds), isNotNull(channels.deletedAt)),
      )
      .returning({ id: channels.id })
  ).map((one) => one.id);
  if (hidden.length === 0) return;
  await transaction
    .delete(voiceSessions)
    .where(inArray(voiceSessions.channelId, hidden));
  if (!DELETE_FILES_WITH_CHAT) return;
  await transaction
    .delete(attachments)
    .where(and(inArray(attachments.channelId, hidden), not(usedElsewhere)));
}

/**
 * Hidden chats that by this database's own account the cleanup hid, and not the person:
 *  - a one-to-one chat of one person with one employee;
 *  - hidden after the cleanup existed on this install, and that employee has had a cleanup for this
 *    person;
 *  - the record of actions has no "chat deleted" by a person, which every such delete writes, and
 *    the record goes back far enough to have held it.
 *
 * One more proof is needed before acting, and only `noMessagesLeft` gives it.
 */
export function hiddenByCleanup(database: Database, also: SQL | undefined) {
  return database
    .select({
      channelId: channels.id,
      userId: channelMemberships.userId,
      agentId: channelAgents.agentId,
      threadId: intelligenceChannelMappings.threadId,
    })
    .from(channels)
    .innerJoin(
      channelMemberships,
      eq(channelMemberships.channelId, channels.id),
    )
    .innerJoin(
      intelligenceChannelMappings,
      and(
        eq(intelligenceChannelMappings.channelId, channels.id),
        eq(intelligenceChannelMappings.userId, channelMemberships.userId),
      ),
    )
    .innerJoin(channelAgents, eq(channelAgents.channelId, channels.id))
    .innerJoin(
      agentChatSummaries,
      and(
        eq(agentChatSummaries.userId, channelMemberships.userId),
        eq(agentChatSummaries.agentId, channelAgents.agentId),
        isNotNull(agentChatSummaries.summarisedAt),
      ),
    )
    .innerJoin(
      chatSummaryEpoch,
      gte(channels.deletedAt, chatSummaryEpoch.startedAt),
    )
    .where(
      and(
        isNull(channels.packageId),
        sql`(select count(*) from ${channelAgents} ca where ca.channel_id = ${channels.id}) = 1`,
        sql`(select count(*) from ${channelMemberships} cm where cm.channel_id = ${channels.id}) = 1`,
        notExists(
          database
            .select({ one: sql`1` })
            .from(auditEvents)
            .where(
              and(
                eq(auditEvents.eventType, "channel.deleted"),
                eq(auditEvents.targetType, "channel"),
                eq(auditEvents.targetId, channels.id),
              ),
            ),
        ),
        sql`exists (select 1 from ${auditEvents} ae where ae.created_at <= ${channels.deletedAt})`,
        also,
      ),
    )
    .orderBy(asc(channels.id));
}

/**
 * The conversation service holds nothing for this chat. The cleanup removes the messages; a person's
 * delete leaves them. Throws when the service cannot be asked, and then nothing is known.
 */
export async function noMessagesLeft(
  conversations: ConversationService,
  one: { threadId: string; userId: string },
): Promise<boolean> {
  return (await conversations.messages(one.threadId, one.userId)).length === 0;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The same chats, starting from another one than the last run did, so that a few that always fail are
 * not always the first ones tried. Told from the clock, so it needs nothing stored and holds over a
 * restart: one further with every hour of the day, and with every `periodMs`, how often a run that is
 * due comes round.
 */
export function startElsewhere<T>(
  chats: T[],
  now: number,
  periodMs: number,
): T[] {
  if (chats.length === 0) return chats;
  const turn =
    Math.floor(now / periodMs) + Math.floor((now % DAY_MS) / HOUR_MS);
  const from = turn % chats.length;
  return [...chats.slice(from), ...chats.slice(0, from)];
}

/** How long to wait after this many tries that left a chat for later: 1, 2, 4… hours, then a day. */
export function hiddenChatsWaitMs(tries: number): number {
  return Math.min(HOUR_MS * 2 ** (tries - 1), DAY_MS);
}

/**
 * Try a few minutes after the start, then again, less and less often, until it is all done. Each try
 * may ask the person's own AI, so an AI that does not answer is not asked every hour for ever.
 */
export function untilHiddenChatsAreEmptied(
  work: () => Promise<boolean>,
  schedule: (
    run: () => void,
    ms: number,
  ) => { unref?: () => void } = setTimeout,
): void {
  let tries = 0;
  const after = (ms: number) => {
    schedule(async () => {
      const done = await work().catch(() => false);
      if (done) return;
      tries += 1;
      after(hiddenChatsWaitMs(tries));
    }, ms).unref?.();
  };
  after(5 * 60_000);
}

const BATCH = 20;
const PAUSE_MS = 200;
const GIVE_UP_AFTER = 3;

/**
 * Empty the chats that versions before v0.1.79 only hid. A few at a time, each chat on its own, so a
 * stop at any point loses nothing: an emptied chat is not found again, and the rest are found by the
 * next run. What was said aloud in them was never read, so `readSpeech` puts it into the summary
 * first. `finished` is false when one was kept for later: the conversation service could not be
 * asked, the summary is switched off, or no AI answered.
 */
export async function emptyHiddenChats(options: {
  database: Database;
  conversations: ConversationService;
  /** Reads what was said, and returns how to save it with the delete. Null: not now. */
  readSpeech: (one: {
    channelId: string;
    userId: string;
    agentId: string;
    /** False once an AI did not answer for this employee in this run: it is not asked again. */
    mayAsk: boolean;
  }) => Promise<((transaction: Transaction) => Promise<void>) | null>;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}): Promise<{ emptied: number; finished: boolean }> {
  const { database, conversations } = options;
  const somethingLeft = or(
    isNotNull(channels.summary),
    isNotNull(channels.lastMessage),
    sql`${channels.description} <> ''`,
    sql`exists (select 1 from ${voiceSessions} vs where vs.channel_id = ${channels.id})`,
    DELETE_FILES_WITH_CHAT
      ? sql`exists (select 1 from ${attachments} where ${attachments.channelId} = ${channels.id} and not ${usedElsewhere})`
      : undefined,
  );
  let emptied = 0;
  let finished = true;
  /** How often in a row an employee's AI did not read a chat: after a few it is not asked again. */
  const unread = new Map<string, number>();
  const hidden = startElsewhere(
    await hiddenByCleanup(database, somethingLeft),
    (options.now ?? Date.now)(),
    DAY_MS,
  );
  for (let at = 0; at < hidden.length; at += BATCH) {
    if (at > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    for (const one of hidden.slice(at, at + BATCH)) {
      try {
        if (!(await noMessagesLeft(conversations, one))) continue;
        const pair = `${one.userId} ${one.agentId}`;
        const saveSpeech = await options.readSpeech({
          ...one,
          mayAsk: (unread.get(pair) ?? 0) < GIVE_UP_AFTER,
        });
        if (!saveSpeech) {
          unread.set(pair, (unread.get(pair) ?? 0) + 1);
          finished = false;
          continue;
        }
        unread.delete(pair);
        await database.transaction(async (transaction) => {
          await saveSpeech(transaction);
          await emptyChats(transaction, [one.channelId]);
        });
        emptied += 1;
      } catch (error) {
        finished = false;
        options.log?.({
          type: "hidden-chat-not-emptied",
          errorName: (error as Error)?.name,
        });
      }
    }
  }
  if (emptied > 0) options.log?.({ type: "hidden-chats-emptied", emptied });
  return { emptied, finished };
}
