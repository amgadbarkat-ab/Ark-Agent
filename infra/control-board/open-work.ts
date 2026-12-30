/**
 * What waits for BlackArk now: the open support cases and the open live chats. One count for the
 * overview, and for the daily report's key (keys.ts); the same cases and chats their pages list. A
 * chat is never counted as a case.
 */
import { NOT_A_CHAT } from "./cases";
import type { Sql } from "./sql";

/** A case in one of these is still BlackArk's to finish. */
export const OPEN_STATUSES = ["new", "open", "waiting"] as const;

export type OpenWork = {
  cases: { open: number; urgent: number; overdue: number };
  /** waiting: the customer asked for a person, and has no answer from one yet. */
  chats: { open: number; waiting: number };
};

export async function openWork(sql: Sql, now: number): Promise<OpenWork> {
  const [cases, chats] = await Promise.all([
    sql.first<OpenWork["cases"]>(
      `SELECT COUNT(*) AS open, COALESCE(SUM(priority = 'urgent'), 0) AS urgent, COALESCE(SUM(sla_due_at < ?), 0) AS overdue
         FROM cases WHERE ${NOT_A_CHAT} AND status IN (${OPEN_STATUSES.map(() => "?").join(", ")})`,
      new Date(now).toISOString(),
      ...OPEN_STATUSES,
    ),
    sql.first<OpenWork["chats"]>(
      "SELECT COUNT(*) AS open, COALESCE(SUM(waiting = 1), 0) AS waiting FROM chats WHERE status = 'open'",
    ),
  ]);
  return {
    cases: cases ?? { open: 0, urgent: 0, overdue: 0 },
    chats: chats ?? { open: 0, waiting: 0 },
  };
}
