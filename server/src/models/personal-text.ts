import type { ConnectionLanguageModel } from "./language-model";

/** The AI a person chose, for one digital employee or for all of theirs; undefined when none. */
export type PersonalModel = (
  actorId: string,
  agentId?: string,
) => Promise<ConnectionLanguageModel | undefined>;

/** Whose words these are, and which digital employee they are for, where that is known. */
export type WordsOf = { actorId?: string; agentId?: string };

/**
 * One question to the AI the person chose, or to the deployment's for somebody who chose none.
 *
 * WHEN THEIRS CANNOT ANSWER, NOBODY ELSE IS ASKED. What a person says goes to the provider they chose
 * and to no other (docs/ark/14-data-protection.md), so a failure is thrown, and whoever asked does what
 * it always did without an answer.
 *
 * The time limit covers finding out which AI it is as well as asking it, and holds for one that does
 * not listen to being stopped.
 */
export async function askPersonalModel(options: {
  personal: PersonalModel;
  who: WordsOf;
  deployment: (signal: AbortSignal) => Promise<string>;
  instruction?: string;
  text: string;
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { who, signal: stopped } = options;
  const limit = AbortSignal.timeout(options.timeoutMs);
  const signal = stopped ? AbortSignal.any([stopped, limit]) : limit;
  signal.throwIfAborted();

  const ask = async () => {
    const model = who.actorId
      ? await options.personal(who.actorId, who.agentId)
      : undefined;
    signal.throwIfAborted();
    if (!model) return options.deployment(signal);
    const result = await Promise.resolve(
      model.doGenerate({
        prompt: [
          ...(options.instruction
            ? [{ role: "system" as const, content: options.instruction }]
            : []),
          { role: "user", content: [{ type: "text", text: options.text }] },
        ],
        maxOutputTokens: options.maxOutputTokens,
        abortSignal: signal,
      }),
    ).catch((error: unknown) => {
      // The kind of failure and never its words: a provider's words can quote a key.
      throw new Error(
        `The model connected in Settings, Models did not answer (${error instanceof Error ? error.name : "unknown"}).`,
      );
    });
    return result.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");
  };

  let onAbort = () => {};
  try {
    return await Promise.race([
      ask(),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
