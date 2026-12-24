/**
 * A routine keeps a place to report into when the weekly cleanup deletes its chat.
 *
 * Two promises meet here: a one-to-one chat's messages are deleted once a week, and a routine that is
 * switched on runs. So the chat is deleted as promised, with everything in it, and the routines that
 * reported into it are pointed at a NEW, empty chat between the same person and the same employee.
 * Nothing of the old chat comes along: not its messages, its last line or its title. What the
 * employee needs from it is in the weekly summary, which it starts every request from.
 *
 * `bringBackRoutineChats` does the same for routines that versions before v0.1.79 left without a
 * chat. It only ever changes where a routine reports: the schedule, the next time and the on/off
 * switch stay as they are, so no missed time is made up.
 */
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { PRIVATE_AGENT_CHANNEL_DESCRIPTION } from "../channels/routes";
import type { Database } from "../db/client";
import {
  agentProfiles,
  channelAgents,
  channelMemberships,
  channels,
  intelligenceChannelMappings,
  routines,
} from "../db/schema";
import type { ConversationService } from "../privacy/conversations";
import { hiddenByCleanup, noMessagesLeft } from "./cleaned-chats";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Point the routines that report into this chat at a new, empty one. Null when none does.
 *
 * The routine rows are locked first, so two callers at once make one chat: the second finds no
 * routine left on the old one.
 */
export async function moveRoutinesToNewChat(
  transaction: Transaction,
  channelId: string,
  mintThreadId: () => string,
): Promise<string | null> {
  const using = await transaction
    .select({ id: routines.id })
    .from(routines)
    .where(eq(routines.channelId, channelId))
    .for("update");
  if (using.length === 0) return null;
  const [old] = await transaction
    .select({ name: channels.name })
    .from(channels)
    .where(eq(channels.id, channelId));
  if (!old) return null;
  const members = await transaction
    .select({
      userId: channelMemberships.userId,
      pinnedAt: channelMemberships.pinnedAt,
    })
    .from(channelMemberships)
    .where(eq(channelMemberships.channelId, channelId));
  const employees = await transaction
    .select({
      agentId: channelAgents.agentId,
      position: channelAgents.position,
    })
    .from(channelAgents)
    .where(eq(channelAgents.channelId, channelId));
  if (members.length === 0 || employees.length === 0) return null;

  const id = `channel_${crypto.randomUUID()}`;
  await transaction.insert(channels).values({
    id,
    name: old.name,
    description: PRIVATE_AGENT_CHANNEL_DESCRIPTION,
  });
  await transaction
    .insert(channelMemberships)
    .values(members.map((member) => ({ channelId: id, ...member })));
  await transaction
    .insert(channelAgents)
    .values(employees.map((employee) => ({ channelId: id, ...employee })));
  await transaction.insert(intelligenceChannelMappings).values(
    members.map((member) => ({
      channelId: id,
      userId: member.userId,
      threadId: mintThreadId(),
    })),
  );
  await transaction
    .update(routines)
    .set({ channelId: id, updatedAt: sql`now()` })
    .where(
      inArray(
        routines.id,
        using.map((one) => one.id),
      ),
    );
  return id;
}

/**
 * Give a new chat to every routine (or the one named) whose chat an earlier version's cleanup
 * deleted. Returns how many chats were made. A chat the PERSON deleted is never brought back:
 * `hiddenByCleanup` and `noMessagesLeft` say how the two are told apart.
 */
export async function bringBackRoutineChats(options: {
  database: Database;
  conversations: ConversationService;
  mintThreadId: () => string;
  routineId?: string;
  log?: (line: Record<string, unknown>) => void;
}): Promise<number> {
  const { database } = options;
  // Its routine reports into it, and the employee that carries it out is still there.
  const usedByRoutine = exists(
    database
      .select({ one: sql`1` })
      .from(routines)
      .innerJoin(
        agentProfiles,
        and(
          eq(agentProfiles.agentId, routines.agentId),
          isNull(agentProfiles.deletedAt),
        ),
      )
      .where(
        and(
          eq(routines.channelId, channels.id),
          eq(routines.ownerUserId, channelMemberships.userId),
          eq(routines.agentId, channelAgents.agentId),
          options.routineId === undefined
            ? undefined
            : eq(routines.id, options.routineId),
        ),
      ),
  );
  let made = 0;
  for (const one of await hiddenByCleanup(database, usedByRoutine)) {
    try {
      if (!(await noMessagesLeft(options.conversations, one))) continue;
      const id = await database.transaction((transaction) =>
        moveRoutinesToNewChat(transaction, one.channelId, options.mintThreadId),
      );
      if (id) made += 1;
    } catch (error) {
      // Asked again on the next pass, and by the routine itself when it is next due.
      options.log?.({
        type: "routine-chat-not-brought-back",
        errorName: (error as Error)?.name,
      });
    }
  }
  if (made > 0) options.log?.({ type: "routine-chats-brought-back", made });
  return made;
}
