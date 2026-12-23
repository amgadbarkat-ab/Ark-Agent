/**
 * Which chats have a voice call going on.
 *
 * The call runs between the person's app and the speech service, so this server sees only its start
 * and, at the end, its transcript being saved. In between, a chat counts as in a call; for at most a
 * day, the longest a saved call may be. Kept in memory: a restart forgets the calls going on.
 */
const LONGEST_CALL_MS = 24 * 60 * 60 * 1000;
const started = new Map<string, number>();

export function callStarted(channelId: string, now = Date.now()): void {
  for (const [id, at] of started)
    if (now - at > LONGEST_CALL_MS) started.delete(id);
  started.set(channelId, now);
}

/** A saved call that ended before the latest one started says nothing about that one. */
export function callSaved(channelId: string, endedAt: Date): void {
  const at = started.get(channelId);
  if (at !== undefined && endedAt.getTime() >= at) started.delete(channelId);
}

export function callGoingOn(channelId: string, now = Date.now()): boolean {
  const at = started.get(channelId);
  return at !== undefined && now - at <= LONGEST_CALL_MS;
}
