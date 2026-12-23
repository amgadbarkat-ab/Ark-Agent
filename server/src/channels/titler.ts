/**
 * One model call for a few words. Not a Bot and not a turn: a title is not said to anybody and is
 * not part of the conversation it names, so there is no runtime work and no thread to hold.
 */
import {
  askDeploymentModel,
  type DeploymentModel,
} from "../models/deployment-text";
import type { ConnectionLanguageModel } from "../models/language-model";
import type { ChannelTitler } from "./summary";

/** Rules, not an example: a model copies an example's subject as readily as its shape. */
const INSTRUCTION = [
  "You name conversations, like a title in a sidebar.",
  "Answer with three to six words naming what the conversation is about.",
  "No quotation marks, no trailing period, no prefix such as 'Conversation about'.",
  "Name the subject itself, not the fact that somebody asked about it.",
  // DT Lab, #83: a conversation whose first answer was an expired-sign-in error was named after the error.
  "Name what the person asked for. If the answer is an error, a refusal or a problem with a connection, ignore it: never name the conversation after an error.",
  // Desk #83: a conversation held in Greek was named in English.
  "Write the title in the language the person wrote in: Greek for a conversation in Greek, English for one in English.",
  "Plain words only: no markdown, no list marks, no asterisks.",
].join(" ");

export type TitlerOptions = {
  /** The model to ask and whose it is, from the tenant package. */
  model: DeploymentModel;
  /** Resolved per call, so a rotated credential is picked up without a restart. */
  resolveApiKey: () => Promise<string | null>;
  environment?: Record<string, string | undefined>;
  /** Injectable so a test drives this without a network. */
  fetchImpl?: typeof fetch;
  /** How long one call may take before it is given up on. */
  timeoutMs?: number;
};

/** No key resolves to null and is not retried; a provider error throws, so the queue retries it. */
export function createChannelTitler(options: TitlerOptions) {
  return async (excerpt: string): Promise<string | null> => {
    const apiKey = await options.resolveApiKey();
    if (!apiKey) return null;

    const answer = await askDeploymentModel({
      model: options.model,
      apiKey,
      instruction: INSTRUCTION,
      text: excerpt,
      maxOutputTokens: 512,
      timeoutMs: options.timeoutMs ?? 20_000,
      environment: options.environment,
      fetchImpl: options.fetchImpl,
    });
    if (!answer.ok) {
      // The number and never the words: this is kept with the work, and a refusal can quote a key.
      await answer.response.body?.cancel().catch(() => undefined);
      throw new Error(
        `The model refused to name a conversation (${answer.response.status}).`,
      );
    }
    return answer.text;
  };
}

/**
 * The same rules, asked of the model the person who owns the conversation chose, when they chose one.
 *
 * A title was only ever asked of the deployment's model. On the desktop that is the model on this
 * computer, and a person who had switched to Claude because theirs could not run their employees got
 * no titles at all: the DT Lab's sidebar (v0.1.14) showed a conversation's last line in place of its
 * name. So their own model answers.
 *
 * WHEN IT CANNOT, NOBODY ELSE IS ASKED. What was said goes to the provider the person chose and to no
 * other (docs/ark/14-data-protection.md). Theirs failing is thrown, so the queue tries it again, and
 * the deployment's model names only the conversations of somebody who chose none.
 */
export function withPersonalModel(
  deployment: ChannelTitler,
  /** The AI the person chose, for this employee or for all of theirs. */
  personal: (
    userId: string,
    agentId?: string,
  ) => Promise<ConnectionLanguageModel | undefined>,
  timeoutMs = 20_000,
): ChannelTitler {
  return async (excerpt, ownerUserId, agentId) => {
    const model = ownerUserId
      ? await personal(ownerUserId, agentId)
      : undefined;
    if (!model) return deployment(excerpt, ownerUserId, agentId);
    const result = await Promise.resolve(
      model.doGenerate({
        prompt: [
          { role: "system", content: INSTRUCTION },
          { role: "user", content: [{ type: "text", text: excerpt }] },
        ],
        // Reasoning tokens come out of this budget, as above.
        maxOutputTokens: 512,
        abortSignal: AbortSignal.timeout(timeoutMs),
      }),
    ).catch((error: unknown) => {
      // The kind of failure and never its words: this is kept, and a provider's words can quote a key.
      throw new Error(
        `The model connected in Settings, Models could not name this conversation (${error instanceof Error ? error.name : "unknown"}).`,
      );
    });
    const text = result.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("")
      .trim();
    return text || null;
  };
}
