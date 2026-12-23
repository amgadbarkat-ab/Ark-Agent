/**
 * One short question to the deployment's own model, answered in plain text: a conversation's title, a
 * weekly summary. Not a turn, so there is no run, no tools and no thread.
 *
 * The address, the way the key is sent and the shape of the question all follow the provider the
 * deployment is set to, in one place, so nothing that asks this way can pick them one by one.
 */
import type { RuntimeModel } from "../copilot";
import { anthropicMessagesUrl, chatCompletionsUrl } from "../routing/model";

export type DeploymentModel = Pick<RuntimeModel, "provider" | "defaultModel">;

export type DeploymentQuestion = {
  model: DeploymentModel;
  apiKey: string;
  instruction: string;
  text: string;
  /** Reasoning tokens come out of this budget, so a cap sized for the answer alone is refused. */
  maxOutputTokens: number;
  timeoutMs: number;
  environment?: Record<string, string | undefined>;
  /** Injectable so a test drives this without a network. */
  fetchImpl?: typeof fetch;
};

/** What the model said. A refusal comes back as it is, and an answer that is not JSON throws. */
export async function askDeploymentModel(
  question: DeploymentQuestion,
): Promise<
  { ok: true; text: string | null } | { ok: false; response: Response }
> {
  const { model, apiKey, instruction, text, maxOutputTokens } = question;
  const environment = question.environment ?? process.env;
  const anthropic = model.provider === "anthropic";
  const response = await (question.fetchImpl ?? fetch)(
    anthropic
      ? anthropicMessagesUrl(environment)
      : chatCompletionsUrl(environment),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(anthropic
          ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
          : { authorization: `Bearer ${apiKey}` }),
      },
      body: JSON.stringify({
        model: model.defaultModel,
        ...(anthropic
          ? {
              system: instruction,
              messages: [{ role: "user", content: text }],
              max_tokens: maxOutputTokens,
            }
          : {
              messages: [
                { role: "system", content: instruction },
                { role: "user", content: text },
              ],
              max_completion_tokens: maxOutputTokens,
            }),
      }),
      signal: AbortSignal.timeout(question.timeoutMs),
    },
  );
  if (!response.ok) return { ok: false, response };
  const body = (await response.json()) as {
    choices?: { message?: { content?: unknown } }[];
    content?: { type?: string; text?: unknown }[];
  } | null;
  const answer = anthropic
    ? body?.content
        ?.map((part) =>
          part?.type === "text" && typeof part.text === "string"
            ? part.text
            : "",
        )
        .join("")
    : body?.choices?.[0]?.message?.content;
  return {
    ok: true,
    text: typeof answer === "string" && answer.trim() ? answer.trim() : null,
  };
}
