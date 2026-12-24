import { describe, expect, test } from "bun:test";
import {
  hiddenChatsWaitMs,
  startElsewhere,
  untilHiddenChatsAreEmptied,
} from "../src/chat-summary/cleaned-chats";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("trying again the chats that were kept for later", () => {
  test("waits longer after each try, and never more than a day", () => {
    expect([1, 2, 3, 4, 5, 6, 60].map(hiddenChatsWaitMs)).toEqual(
      [1, 2, 4, 8, 16, 24, 24].map((hours) => hours * HOUR),
    );
  });

  test("the first try is a few minutes after the start; it stops once all are done", async () => {
    const waits: number[] = [];
    let next: (() => void) | undefined;
    let tries = 0;
    untilHiddenChatsAreEmptied(
      async () => {
        tries += 1;
        if (tries === 2) throw new Error("down");
        return tries === 4;
      },
      (run, ms) => {
        waits.push(ms);
        next = run;
        return {};
      },
    );
    for (let i = 0; i < 5; i += 1) {
      const run = next;
      next = undefined;
      run?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(tries).toBe(4);
    expect(waits).toEqual([5 * MINUTE, HOUR, 2 * HOUR, 4 * HOUR]);
  });

  test("each run starts from another chat, an hour later the same night and a period later at the same hour", () => {
    const week = 7 * 24 * HOUR;
    const at = Date.parse("2026-12-27T01:00:00.000Z");
    for (const size of [2, 3, 7, 24, 168]) {
      const chats = Array.from({ length: size }, (_, i) => i);
      const first = startElsewhere(chats, at, week);
      expect([...first].sort((a, b) => a - b)).toEqual(chats);
      expect(startElsewhere(chats, at + HOUR, week)[0]).not.toBe(first[0]);
      expect(startElsewhere(chats, at + week, week)[0]).not.toBe(first[0]);
    }
    expect(startElsewhere([], at, week)).toEqual([]);
  });
});
