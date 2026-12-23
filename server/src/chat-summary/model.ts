/**
 * The model that writes an employee's weekly summary: the one the person chose (on this computer or
 * with their API key), and the deployment's own model for somebody who chose none, exactly as a
 * conversation's title is asked (channels/titler.ts). When theirs cannot answer nobody else is asked:
 * the conversations go to the provider the person chose and to no other. Not a turn: a summary is not
 * said to anybody.
 */
import {
  askDeploymentModel,
  type DeploymentModel,
} from "../models/deployment-text";
import type { ConnectionLanguageModel } from "../models/language-model";
import type { SummaryModel } from "./service";

/** A summary is long; reasoning tokens come out of the same budget. */
const MAX_OUTPUT_TOKENS = 4096;

export function summaryModel(options: {
  personal: (userId: string) => Promise<ConnectionLanguageModel | undefined>;
  /** The deployment's model and whose it is, from the tenant package. */
  model: DeploymentModel;
  resolveApiKey: () => Promise<string | null>;
  environment?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): SummaryModel {
  const timeoutMs = options.timeoutMs ?? 180_000;
  return async (userId, instruction, text) => {
    const model = await options.personal(userId);
    if (model) {
      const result = await Promise.resolve(
        model.doGenerate({
          prompt: [
            { role: "system", content: instruction },
            { role: "user", content: [{ type: "text", text }] },
          ],
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          abortSignal: AbortSignal.timeout(timeoutMs),
        }),
      ).catch((error: unknown) => {
        // The kind of failure and never its words: this is kept, and a provider's words can quote a key.
        throw new Error(
          `The model connected in Settings, Models could not write the summary (${error instanceof Error ? error.name : "unknown"}).`,
        );
      });
      const answer = result.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("")
        .trim();
      return answer || null;
    }
    const apiKey = await options.resolveApiKey();
    if (!apiKey) return null;
    const answer = await askDeploymentModel({
      model: options.model,
      apiKey,
      instruction,
      text,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      timeoutMs,
      environment: options.environment,
      fetchImpl: options.fetchImpl,
    }).catch((error: unknown) => {
      // An answer that is not JSON is no summary; no connection is still an error, as before.
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    return answer?.ok ? answer.text : null;
  };
}
