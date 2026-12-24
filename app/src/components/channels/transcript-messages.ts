import type { Message, UserMessage } from "@ag-ui/core";
import type { Attachment } from "@copilotkit/react-core/v2";
import type { PickedSkill } from "@/lib/plugins/skill-commands";

/**
 * Everything the first message of a conversation carries from the screen it was typed on.
 *
 * All three, and not the text alone: a `/skill` is a chip in the text and an instruction beside it,
 * so a message that crossed as text arrived naming a skill the employee was never given.
 */
export type FirstMessage = {
  text: string;
  /** The picked skills, already read from what the addressed employee holds. */
  skills: PickedSkill[];
  /** Files stored in the conversation this message opens. */
  attachments: Attachment[];
};

/**
 * What a transcript shows while a brand-new channel is still joining.
 *
 * NOT DECIDED ON `messages.length`: the runtime replaces its messages wholesale, so the seed would
 * be dropped on the first assistant token with the person's own turn already gone. A role rather
 * than an id, because the agent's copy and the restored copy each mint their own.
 */
export function transcriptMessages(
  messages: readonly Message[],
  seed: Message | null,
): readonly Message[] {
  if (seed === null) {
    return messages;
  }
  if (messages.some((message) => message.role === "user")) {
    return messages;
  }
  return [seed, ...messages];
}

/** The person's message, in the shape the transcript and the agent both take. */
export function seedMessage(
  content: UserMessage["content"],
  id: string,
): Message {
  return { id, role: "user", content };
}

/**
 * The message a channel was created by, waiting for the screen that will send it.
 *
 * A module-level map rather than router state because `HistoryState` is an empty interface and
 * typing a value into it means augmenting `@tanstack/history`, which is not a dependency of this
 * app. It also earns something router state would not give: taking is destructive, so a component
 * that mounts twice cannot send the same message twice.
 *
 * Deliberately not persisted. A reload finds nothing here, which is correct, by then the message
 * is in the thread and arrives through the normal replay.
 */
const firstMessages = new Map<string, FirstMessage>();

export function stashFirstMessage(
  channelId: string,
  message: FirstMessage,
): void {
  firstMessages.set(channelId, message);
}

/** Read the pending first message and forget it. Null for a channel opened any other way. */
export function takeFirstMessage(channelId: string): FirstMessage | null {
  const message = firstMessages.get(channelId) ?? null;
  firstMessages.delete(channelId);
  return message;
}

/**
 * What the person typed after sending the first message, carried into the conversation it opens.
 *
 * The home composer stays writable while the employee is being picked, which with a slow model can
 * take seconds, and people use that time to write their next message. The page it was typed on is
 * then replaced, so without this those words went with it (DT Lab, v0.1.19). Same map and the same
 * once-only taking as the first message, for the same reasons.
 */
const carriedDrafts = new Map<string, string>();

export function stashCarriedDraft(channelId: string, text: string): void {
  carriedDrafts.set(channelId, text);
}

/** Read what was typed during the start and forget it. Null when nothing was. */
export function takeCarriedDraft(channelId: string): string | null {
  const text = carriedDrafts.get(channelId) ?? null;
  carriedDrafts.delete(channelId);
  return text;
}
