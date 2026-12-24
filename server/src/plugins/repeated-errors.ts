/**
 * How often one run has had the same error from the same tool, one straight after the other.
 *
 * A small model that is refused a lookup tends to try it again with a slightly different word, and
 * each try costs the customer. The call itself is never held back, because the next one may be right:
 * what changes is the answer, which after {@link SAME_ERROR_LIMIT} says to stop.
 *
 * Kept in memory: a run lives in one process, and losing the count costs one more try.
 */
export const SAME_ERROR_LIMIT = 3;
const MAX_REMEMBERED = 1_000;

const seen = new Map<string, { kind: string; times: number }>();

/** The error without the words and numbers that change from call to call. */
function kindOf(text: string): string {
  return text.replace(/“[^”]*”|«[^»]*»|"[^"]*"|\d+/g, "·").slice(0, 300);
}

/** How many times in a row this error has now come back, this one included. Zero after a success. */
export function timesInARow(
  call: { runId: string; botId: string; ref: string },
  result: { text: string; isError: boolean },
): number {
  const key = JSON.stringify([call.runId, call.botId, call.ref]);
  const last = seen.get(key);
  seen.delete(key);
  if (!result.isError) return 0;
  const kind = kindOf(result.text);
  const times = last?.kind === kind ? last.times + 1 : 1;
  seen.set(key, { kind, times });
  if (seen.size > MAX_REMEMBERED) {
    const oldest = seen.keys().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  return times;
}
