import { and, eq, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db/client";
import { revokedAccess, teamMembers, users } from "../db/schema";

/**
 * Whether the person in this column may still use this ArkAgent: not removed by an administrator,
 * and not a sub-profile that is unpaid, suspended or removed (the same reading as accounts/team.ts,
 * `standingOf`).
 *
 * For work done on somebody's behalf with nobody signed in, where no session is there to ask.
 */
export function stillHere(column: PgColumn): SQL {
  // Named with its table: drizzle leaves the table out in a single-table select, and a bare
  // `user_id` would then mean the sub-profile's own column.
  const userId = sql`${column.table}.${sql.identifier(column.name)}`;
  return sql`not exists (
  select 1 from ${users} u join ${revokedAccess} r on r.email = lower(u.email)
  where u.id = ${userId}
) and not exists (
  select 1 from ${teamMembers} t
  where t.user_id = ${userId}
    and t.kind <> 'admin' and t.status <> 'active'
)`;
}

/** The same, for one person: false as well when there is nobody by that id. */
export async function isStillHere(
  database: Database,
  userId: string,
): Promise<boolean> {
  const [row] = await database
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), stillHere(users.id)))
    .limit(1);
  return row !== undefined;
}
