import { inArray } from "drizzle-orm";
import type { Database } from "../db/client";
import { agentProfiles } from "../db/schema";

/**
 * Whether one digital employee may ask another for work without a grant from an administrator.
 *
 * ANY TWO EMPLOYEES OF ONE PERSON MAY, from any conversation, whoever leads. The person made both,
 * and could put the same question to either. A grant (`HANDOFF_GRANT`) stays the way to reach anybody
 * else: a platform employee, or one that belongs to another person.
 *
 * FOR THE PERSON THE RUN IS FOR. Both employees must belong to them, not only to each other's owner:
 * a shared employee is used by people who do not own it, and its owner's other employees are not
 * theirs to put to work.
 *
 * Neither may be deleted. Read on every ask and never held. How much may be asked is not decided
 * here: the depth, fan-out and per-request caps apply on top, and the employee that is asked runs for
 * the same person, with its own tools, its own limits and the same approvals.
 */
export function createTeamReach(database: Database) {
  return async function mayAsk(
    fromBotId: string,
    toBotId: string,
    actorId: string,
  ): Promise<boolean> {
    const rows = await database
      .select({
        id: agentProfiles.agentId,
        owner: agentProfiles.ownerUserId,
        deletedAt: agentProfiles.deletedAt,
      })
      .from(agentProfiles)
      .where(inArray(agentProfiles.agentId, [fromBotId, toBotId]));
    const theirs = (id: string) =>
      rows.some(
        (row) =>
          row.id === id && row.owner === actorId && row.deletedAt === null,
      );
    return theirs(fromBotId) && theirs(toBotId);
  };
}
