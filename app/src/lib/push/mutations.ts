import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import { tNow } from "@/lib/i18n";
import {
  closeRequestNotifications,
  currentSubscription,
  noteSignedOut,
  subscribeDevice,
} from "@/lib/push/device";
import { type PushTestResult, pushKeys } from "@/lib/push/queries";

const FALLBACK = tNow("Could not change notifications");

function invalidate(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: pushKeys.all });
}

/**
 * Turn notifications on for this browser: allow, subscribe, tell the server.
 *
 * If the server will not take the subscription, the browser's is dropped again, so this browser is
 * never left believing it is subscribed to something nobody will send to.
 */
export function enablePushMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (publicKey: string): Promise<void> => {
      const { record, unsubscribe } = await subscribeDevice(publicKey);
      try {
        await client("/api/push/subscription", {
          method: "PUT",
          body: record,
          fallback: FALLBACK,
        });
      } catch (thrown) {
        await unsubscribe().catch(() => undefined);
        throw thrown;
      }
    },
    onSettled: () => invalidate(queryClient),
  });
}

/** Turn them off here: the server forgets this browser first, then the browser lets go. */
export function disablePushMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (): Promise<void> => {
      const subscription = await currentSubscription();
      if (!subscription) return;
      await client("/api/push/subscription", {
        method: "DELETE",
        body: { endpoint: subscription.endpoint },
        fallback: FALLBACK,
      });
      await subscription.unsubscribe();
    },
    onSettled: () => invalidate(queryClient),
  });
}

async function showDetailsHere(showDetails: boolean): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await client("/api/push/subscription/details", {
    method: "PATCH",
    body: { endpoint: subscription.endpoint, showDetails },
    fallback: FALLBACK,
  });
}

/** Whether notifications to this browser say what is asked, and can be answered from there. */
export function pushDetailsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (showDetails: boolean): Promise<void> => {
      await showDetailsHere(showDetails);
      if (showDetails) await noteSignedOut(false);
    },
    onSettled: () => invalidate(queryClient),
  });
}

/** How long signing out waits for this. A person who presses Sign out is leaving now. */
const QUIET_WITHIN_MS = 2_000;

/**
 * Before signing out: this browser stops saying what is asked, and what it already says is taken
 * down. Whoever picks it up next would otherwise read it. A step inside signing out, so it never
 * throws and never holds it up; the routine notifications stay on, as they were.
 */
export async function quietThisDevice(): Promise<void> {
  const quiet = (async () => {
    await closeRequestNotifications("all");
    if (!(await currentSubscription())) return;
    // On this device first, which needs nobody to answer; then the server.
    await noteSignedOut(true).catch(() => undefined);
    await showDetailsHere(false);
  })().catch(() => undefined);
  await Promise.race([
    quiet,
    new Promise<void>((resolve) => setTimeout(resolve, QUIET_WITHIN_MS)),
  ]);
}

/**
 * Send this person's devices a notification now. A button somebody pressed, so a write; it changes
 * nothing that is cached, because a notification is not state the screen shows.
 */
export function testPushMutationOptions() {
  return mutationOptions({
    mutationFn: async (): Promise<PushTestResult> =>
      (
        await client("/api/push/test", {
          method: "POST",
          fallback: "Could not send a test notification",
        })
      ).json(),
  });
}
