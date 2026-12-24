import { expect, test } from "bun:test";
import { startStagedCleanup } from "../src/channels/staged-cleanup";

/**
 * That a server on its own clears files nobody sent. What the clean-up deletes and keeps is
 * `attachment-sweeper.test.ts`; this is only when it runs, and with which window.
 */

function harness(environment: Record<string, string | undefined>) {
  const runs: (() => void)[] = [];
  const asked: number[] = [];
  const started = startStagedCleanup({
    environment,
    cull: async ({ olderThanHours }) => {
      asked.push(olderThanHours);
      if (asked.length === 1) throw new Error("the database blinked");
      return 0;
    },
    schedule: (run) => {
      runs.push(run);
      return {};
    },
  });
  const pass = async () => {
    runs.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { started, asked, pass };
}

test("a server that runs by itself clears unsent files again and again, and one failure does not stop it", async () => {
  const { asked, pass } = harness({});
  await pass();
  await pass();
  expect(asked).toEqual([24, 24]);
});

test("in a cluster the scheduled job does it, with the window its operator chose", async () => {
  const { started, asked, pass } = harness({
    KUBERNETES_SERVICE_HOST: "10.0.0.1",
  });
  expect(started).toBeNull();
  await pass();
  expect(asked).toEqual([]);
});
