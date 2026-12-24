import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { pushSubscriptions, revokedAccess, users } from "../db/schema";

/** What a browser gives when it subscribes: where to send, and the keys to encrypt with. */
export type PushSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type StoredSubscription = PushSubscriptionInput & {
  id: string;
  /**
   * Whether a notification to it may say what a digital employee asks for: chosen on it, on a
   * session that is still signed in.
   */
  showDetails: boolean;
};

/** The most devices one person has registered. A new one beyond it replaces the oldest. */
export const MOST_DEVICES_PER_PERSON = 10;

export type PushStore = {
  /**
   * Register a device for a person. The same endpoint saved again is the same device, moved to
   * whoever is signed in on it now.
   */
  save: (userId: string, input: PushSubscriptionInput) => Promise<void>;
  /** Forget one of the person's own devices. Somebody else's is not theirs to forget. */
  remove: (userId: string, endpoint: string) => Promise<boolean>;
  /** Forget a device whatever its owner: the push service said it is gone. */
  removeEverywhere: (endpoint: string) => Promise<void>;
  /** Where to send this person's notifications. Nowhere for somebody removed or suspended. */
  forUser: (userId: string) => Promise<StoredSubscription[]>;
  count: (userId: string) => Promise<number>;
  /** Whether one of the person's own devices shows details. False for one that is not theirs. */
  showsDetails: (userId: string, endpoint: string) => Promise<boolean>;
  /**
   * Show details on one of their own, for as long as this session of theirs lasts, or stop with
   * null. Nothing happens for a device that is not theirs.
   */
  setShowDetails: (
    userId: string,
    endpoint: string,
    sessionId: string | null,
  ) => Promise<void>;
};

/**
 * Whether the session details were chosen on is still this person's and still signed in.
 *
 * The outer columns are written out with their table: inside the subquery drizzle would write them
 * bare, and `user_id` there is the session's own.
 */
export const showsDetailsNow = sql<boolean>`exists (
  select 1 from sessions s
  where s.id = "push_subscriptions"."details_session_id"
    and s.user_id = "push_subscriptions"."user_id"
    and s.expires_at > now()
)`;

/**
 * Whether the person may still use this deployment: not removed by an administrator, and not a
 * sub-profile that is unpaid, suspended or removed (the same reading as accounts/team.ts,
 * `standingOf`). Asked here, on every send, because a digital employee can still be at work for
 * somebody who may no longer sign in.
 */
const stillHere = sql`not exists (
  select 1 from ${users} u join ${revokedAccess} r on r.email = lower(u.email)
  where u.id = "push_subscriptions"."user_id"
) and not exists (
  select 1 from team_members t
  where t.user_id = "push_subscriptions"."user_id"
    and t.kind <> 'admin' and t.status <> 'active'
)`;

export function createPushStore(database: Database): PushStore {
  return {
    async save(userId, input) {
      await database
        .insert(pushSubscriptions)
        .values({ userId, ...input })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            userId,
            p256dh: input.p256dh,
            auth: input.auth,
            createdAt: new Date(),
            // The last person's choice is not this one's.
            detailsSessionId: sql`case when ${pushSubscriptions.userId} = ${userId} then ${pushSubscriptions.detailsSessionId} end`,
          },
        });
      // Newest first is kept; what is past the limit is the oldest.
      const mine = await database
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
        .orderBy(asc(pushSubscriptions.createdAt));
      const surplus = mine.slice(
        0,
        Math.max(0, mine.length - MOST_DEVICES_PER_PERSON),
      );
      if (surplus.length > 0) {
        await database.delete(pushSubscriptions).where(
          inArray(
            pushSubscriptions.id,
            surplus.map((row) => row.id),
          ),
        );
      }
    },
    async remove(userId, endpoint) {
      const removed = await database
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.endpoint, endpoint),
          ),
        )
        .returning({ id: pushSubscriptions.id });
      return removed.length > 0;
    },
    async removeEverywhere(endpoint) {
      await database
        .delete(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, endpoint));
    },
    async forUser(userId) {
      return database
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          showDetails: showsDetailsNow,
        })
        .from(pushSubscriptions)
        .where(and(eq(pushSubscriptions.userId, userId), stillHere));
    },
    async count(userId) {
      const rows = await database
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId));
      return rows.length;
    },
    async showsDetails(userId, endpoint) {
      const [row] = await database
        .select({ showDetails: showsDetailsNow })
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.endpoint, endpoint),
          ),
        );
      return row?.showDetails ?? false;
    },
    async setShowDetails(userId, endpoint, sessionId) {
      await database
        .update(pushSubscriptions)
        .set({ detailsSessionId: sessionId })
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.endpoint, endpoint),
          ),
        );
    },
  };
}
