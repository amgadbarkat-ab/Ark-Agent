import type { Message } from "@ag-ui/core";
import { useSyncExternalStore } from "react";

/**
 * The open conversation, lent to the Activity panel beside it.
 *
 * The chat holds the messages and the panel is drawn by the page around it. The panel reads the same
 * messages the chat draws, so what it lists is the record of the conversation itself: complete after a
 * reload, the same for every engine, and never a second copy that could say something else.
 */
export type ConversationLog = {
  messages: readonly Readonly<Message>[];
  /** The last turn is still going on. */
  active: boolean;
  /** Names of the tools whose drawing belongs in the chat, not in the panel. */
  drawnTools: ReadonlySet<string>;
  /** When an answer arrived, by call. Only for what happened while the conversation was open. */
  answeredAt: ReadonlyMap<string, number>;
};

const logs = new Map<string, ConversationLog>();
const times = new Map<string, Map<string, number | undefined>>();
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};

export function publishConversation(
  threadId: string,
  { messages, active, drawnTools }: Omit<ConversationLog, "answeredAt">,
): void {
  const seen = times.get(threadId) ?? new Map<string, number | undefined>();
  times.set(threadId, seen);
  for (const message of messages) {
    if (message?.role !== "tool" || seen.has(message.toolCallId)) continue;
    // What was there when the conversation opened has no time of its own, and none is made up for it.
    seen.set(message.toolCallId, active ? Date.now() : undefined);
  }
  const answeredAt = new Map(
    [...seen].filter((each): each is [string, number] => each[1] !== undefined),
  );
  logs.set(threadId, { messages, active, drawnTools, answeredAt });
  changed();
}

/** The conversation was closed. */
export function forgetConversation(threadId: string): void {
  if (logs.delete(threadId)) changed();
}

export function useConversationLog(
  threadId: string,
): ConversationLog | undefined {
  const read = () => logs.get(threadId);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
