/**
 * What a digital employee is told it has left on a run, on its way from the server to the model.
 *
 * The server writes the note (`server/src/agents/run-limits.ts`) and puts it beside the run, in its
 * forwarded props, where the run's signed statement already travels. Whoever talks to the model (the
 * server itself for a built-in employee, the Bots for the others) adds it to what the model reads.
 *
 * AT THE VERY END, NEVER IN THE SYSTEM PROMPT. A provider reads a prompt it has seen before at a
 * fraction of the price, up to the first thing that changed, and these values change every turn. In
 * front of the conversation they would make every turn pay for all of it again. On the last message,
 * everything before it is byte for byte what it was.
 *
 * On that message rather than as one of its own, because some models accept only a person and an
 * assistant taking turns, and because a second system message is refused by some providers and moved
 * to the front by others. It is added to the copy the model is sent and to nothing that is kept, so
 * the transcript never shows it.
 */
export const RUN_LIMITS_PROP = "openbotRunLimits";

/** The note a run carries, or nothing. */
export function runLimitsOf(forwardedProps: unknown): string | undefined {
  const note = (forwardedProps as Record<string, unknown> | null | undefined)?.[
    RUN_LIMITS_PROP
  ];
  return typeof note === "string" && note.trim() ? note : undefined;
}

/**
 * The messages with the note at the end of the last thing the model is asked to answer: what the
 * person said, or the result of a tool. The same array when there is no note or nothing to answer.
 */
export function withRunLimits<M extends { role: string; content?: unknown }>(
  messages: M[],
  note: string | undefined,
): M[] {
  if (!note) return messages;
  const at = messages.findLastIndex(
    (message) => message.role === "user" || message.role === "tool",
  );
  const message = messages[at];
  if (!message) return messages;
  const content = Array.isArray(message.content)
    ? [...message.content, { type: "text", text: note }]
    : `${String(message.content ?? "")}\n\n${note}`;
  return messages.with(at, { ...message, content });
}
