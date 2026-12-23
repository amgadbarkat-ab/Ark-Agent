import { and, eq, type SQL } from "drizzle-orm";
import type { Database } from "../db/client";
import { approvals } from "../db/schema";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Closes the requests that waited on something the person has just deleted.
 *
 * A deleted conversation, or a deleted digital employee, used to leave its requests under Needs you
 * for a week: a question about work nobody can see any more, whose answer had nowhere to go. Run on
 * the transaction that deletes, so the two happen together or not at all. Only what is still
 * waiting: a decision already taken is part of the record.
 */
export async function closeWaitingApprovals(
  transaction: Transaction,
  which: SQL | undefined,
  reason: string,
): Promise<void> {
  await transaction
    .update(approvals)
    .set({ status: "expired", decidedAt: new Date(), result: reason })
    .where(and(eq(approvals.status, "pending"), which));
}
