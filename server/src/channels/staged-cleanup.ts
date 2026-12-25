import { type Repeating, repeatAfterEach } from "../work/loop";

/**
 * Clearing files nobody sent, on a server that runs by itself: the desktop app and a single container.
 *
 * In a cluster a scheduled job runs the same function, hourly, with a window its operator can change,
 * so the server leaves it to that job there. Everywhere else there was nothing to run it, and unsent
 * files stayed for good.
 *
 * Nobody chose this here, so it takes only what was certainly never sent (`keepIfInDoubt`): never a
 * file from before the version that brought it, and never one whose conversation went on after it.
 *
 * Two servers on one database may both do this: each statement skips what the other holds, and a file
 * that is already gone is simply not there to delete.
 */
export const CLEARED_AFTER_HOURS = 24;
/** Four times an hour, because a desktop app may not be open for a whole one. */
const EVERY_MS = 15 * 60 * 1_000;

export function startStagedCleanup(options: {
  cull: (options: {
    olderThanHours: number;
    keepIfInDoubt: true;
  }) => Promise<number>;
  environment?: Record<string, string | undefined>;
  schedule?: Parameters<typeof repeatAfterEach>[2];
}): Repeating | null {
  const environment = options.environment ?? process.env;
  // Set by Kubernetes in every pod.
  if (environment.KUBERNETES_SERVICE_HOST) return null;
  return repeatAfterEach(
    async () => {
      try {
        const deleted = await options.cull({
          olderThanHours: CLEARED_AFTER_HOURS,
          keepIfInDoubt: true,
        });
        if (deleted > 0) {
          console.info(JSON.stringify({ type: "attachment-cull", deleted }));
        }
      } catch (error) {
        console.warn(
          "[attachments] unsent files could not be cleared:",
          error instanceof Error ? error.message : error,
        );
      }
    },
    EVERY_MS,
    options.schedule,
  );
}
