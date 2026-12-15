import { describe, expect, test } from "bun:test";
import {
  decodeModelOverride,
  encodeModelOverride,
  type ModelOverride,
} from "../../shared/model-header";
import { buildOverrideModel, resolveOverride } from "../src/model-override";

/**
 * A newer OpenAI model a person chose in Settings, then Models, reaches this Bot through the
 * deployment's model gateway, whose address is the deployment's own, not OpenAI's. It must still be
 * driven through OpenAI's newer Responses API: on the older chat API those models refuse tool calls
 * (GPT-6 Luna, COO and Amgad, 14 Dec 2026).
 */
function throughGateway(model: string, endpoint?: "openai"): ModelOverride {
  const header = encodeModelOverride({
    protocol: "openai",
    baseUrl: "/api/model-gateway/openai/v1",
    apiKey: "grant-for-one-connection",
    model,
    via: "gateway",
    ...(endpoint ? { endpoint } : {}),
  });
  const decoded = decodeModelOverride(header);
  if (!decoded) throw new Error("the header did not survive the trip");
  return resolveOverride(decoded, "http://127.0.0.1:4000/api/tools");
}

const usesResponses = (model: unknown) =>
  (model as { useResponsesApi?: boolean }).useResponsesApi === true;

describe("a model chosen in Settings, through the gateway", () => {
  test("GPT-6 on OpenAI's own endpoint uses the Responses API", () => {
    const override = throughGateway("gpt-6-luna", "openai");
    expect(override.endpoint).toBe("openai");
    expect(usesResponses(buildOverrideModel(override))).toBe(true);
  });

  test("gpt-5.6 too, which refused tool calls on the chat API", () => {
    expect(
      usesResponses(
        buildOverrideModel(throughGateway("gpt-5.6-mini", "openai")),
      ),
    ).toBe(true);
  });

  test("gpt-5.5 stays on the chat API it always used", () => {
    expect(
      usesResponses(buildOverrideModel(throughGateway("gpt-5.5", "openai"))),
    ).toBe(false);
  });

  test("another OpenAI-compatible provider never gets the newer API it does not have", () => {
    expect(
      usesResponses(buildOverrideModel(throughGateway("gpt-6-luna"))),
    ).toBe(false);
  });
});
