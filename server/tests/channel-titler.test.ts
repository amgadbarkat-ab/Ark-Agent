import { describe, expect, test } from "bun:test";
import { createChannelTitler, withPersonalModel } from "../src/channels/titler";
import { modelForBot } from "../src/models/for-actor";

function respondWith(body: unknown, status = 200) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return new Response(
      typeof body === "string" ? body : JSON.stringify(body),
      { status },
    );
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("asking the model for a title", () => {
  test("sends the excerpt to the deployment's own model", async () => {
    const { calls, fetchImpl } = respondWith({
      choices: [{ message: { content: "Travel receipt rules" } }],
    });

    const answer = await createChannelTitler({
      model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
      resolveApiKey: async () => "key-123",
      environment: {},
      fetchImpl,
    })("Asked: which receipts count as travel?");

    expect(answer).toBe("Travel receipt rules");
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(calls[0]?.body.model).toBe("gpt-4.1-mini");
  });

  test("asks the endpoint OPENAI_BASE_URL names, not OpenAI", async () => {
    const { calls, fetchImpl } = respondWith({
      choices: [{ message: { content: "Travel receipt rules" } }],
    });

    await createChannelTitler({
      model: { provider: "openai", defaultModel: "openai/gpt-5.6-terra" },
      resolveApiKey: async () => "gateway-key",
      environment: { OPENAI_BASE_URL: "https://gateway.internal/v1" },
      fetchImpl,
    })("Asked: which receipts count as travel?");

    expect(calls.map((call) => call.url)).toEqual([
      "https://gateway.internal/v1/chat/completions",
    ]);
  });

  test("reads OPENAI_BASE_URL from the process when no environment is passed", async () => {
    const { calls, fetchImpl } = respondWith({
      choices: [{ message: { content: "Travel receipt rules" } }],
    });
    const previous = process.env.OPENAI_BASE_URL;
    process.env.OPENAI_BASE_URL = "http://localhost:4010";
    try {
      await createChannelTitler({
        model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
        resolveApiKey: async () => "gateway-key",
        fetchImpl,
      })("Asked: anything?");
    } finally {
      if (previous === undefined) delete process.env.OPENAI_BASE_URL;
      else process.env.OPENAI_BASE_URL = previous;
    }

    expect(calls[0]?.url).toBe("http://localhost:4010/v1/chat/completions");
  });

  test("asks nothing at all when the deployment has no key", async () => {
    const { calls, fetchImpl } = respondWith({});

    const answer = await createChannelTitler({
      model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
      resolveApiKey: async () => null,
      fetchImpl,
    })("Asked: anything?");

    // Not a failure. A deployment with no model configured does not name conversations, and must
    // not spend a request finding that out on every pass.
    expect(answer).toBeNull();
    expect(calls).toHaveLength(0);
  });

  test("throws when the provider refuses, so the work is tried again", async () => {
    const { fetchImpl } = respondWith("rate limited", 429);

    await expect(
      createChannelTitler({
        model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
        resolveApiKey: async () => "key-123",
        fetchImpl,
      })("Asked: anything?"),
    ).rejects.toThrow("429");
  });

  test("keeps the number of a refusal and none of its words", async () => {
    const { fetchImpl } = respondWith(
      "<html>\n  <body>Incorrect API key: sk-test-1234</body>\n</html>",
      503,
    );

    // The message ends up on the work item as the reason it was released, so neither a page of HTML
    // nor a key a provider quotes back may be in it.
    const thrown = await createChannelTitler({
      model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
      resolveApiKey: async () => "key-123",
      fetchImpl,
    })("Asked: anything?").catch((error: Error) => error.message);

    expect(thrown).toBe("The model refused to name a conversation (503).");
  });

  test("an empty completion is no answer rather than an empty title", async () => {
    const { fetchImpl } = respondWith({
      choices: [{ message: { content: "   " } }],
    });

    const answer = await createChannelTitler({
      model: { provider: "openai", defaultModel: "gpt-4.1-mini" },
      resolveApiKey: async () => "key-123",
      fetchImpl,
    })("Asked: anything?");

    expect(answer).toBeNull();
  });
});

describe("a title asked of the model the person chose", () => {
  // Shaped like the language model a connection opens, answering with the text it is given.
  const theirs = (answer: string | Error) =>
    ({
      specificationVersion: "v3",
      doGenerate: async () => {
        if (answer instanceof Error) throw answer;
        return { content: [{ type: "text", text: answer }] };
      },
    }) as never;

  test("their own model names the conversation, and the deployment's is not asked", async () => {
    const asked: string[] = [];
    const title = withPersonalModel(
      async () => {
        asked.push("deployment");
        return "From the deployment";
      },
      async () => theirs("Unreceipted client dinner"),
    );
    expect(await title("Asked: ...", "person-1")).toBe(
      "Unreceipted client dinner",
    );
    expect(asked).toEqual([]);
  });

  test("somebody with no model of their own is named by the deployment's, as before", async () => {
    const title = withPersonalModel(
      async () => "From the deployment",
      async () => undefined,
    );
    expect(await title("Asked: ...", "person-1")).toBe("From the deployment");
  });

  test("the employee it is with is told apart, and the deployment is not asked", async () => {
    const asked: unknown[] = [];
    const title = withPersonalModel(
      async () => "From the deployment",
      async (userId, agentId) => {
        asked.push([userId, agentId]);
        return theirs("Unreceipted client dinner");
      },
    );
    expect(await title("Asked: ...", "person-1", "bookkeeper")).toBe(
      "Unreceipted client dinner",
    );
    expect(asked).toEqual([["person-1", "bookkeeper"]]);
  });

  test("the AI chosen for one employee comes before the default, and none is none", () => {
    const own = theirs("own");
    const usual = theirs("usual");
    const forBot = new Map([["bookkeeper", own]]);
    const chosen = { connection: usual, forBot };
    expect(modelForBot(chosen, "bookkeeper")).toBe(own);
    expect(modelForBot(chosen, "sales")).toBe(usual);
    expect(modelForBot(chosen, undefined)).toBe(usual);
    expect(modelForBot({ forBot }, "bookkeeper")).toBe(own);
    expect(modelForBot({ forBot }, "sales")).toBeUndefined();
    expect(modelForBot(undefined, "sales")).toBeUndefined();
  });

  test("when theirs cannot answer, no other model is asked and the work is tried again", async () => {
    const asked: string[] = [];
    const deployment = async () => {
      asked.push("deployment");
      return "From the deployment";
    };
    const failing = withPersonalModel(deployment, async () =>
      theirs(new Error("refused: key sk-test-1234")),
    );
    const refusal = await failing("Asked: ...", "person-1").catch(
      (error: Error) => error.message,
    );
    expect(refusal).toContain("could not name this conversation");
    // What is thrown is kept with the work, so it never quotes the provider.
    expect(refusal).not.toContain("sk-test");
    const unread = withPersonalModel(deployment, async () => {
      throw new Error("their connection could not be read");
    });
    await expect(unread("Asked: ...", "person-1")).rejects.toThrow();
    const wordless = withPersonalModel(deployment, async () => theirs(" "));
    expect(await wordless("Asked: ...", "person-1")).toBeNull();
    expect(asked).toEqual([]);
  });
});

test("the title is asked for in the person's language, as plain words (desk #83)", async () => {
  let sent: { messages: Array<{ role: string; content: string }> } | undefined;
  const titler = createChannelTitler({
    model: { provider: "openai", defaultModel: "m" },
    resolveApiKey: async () => "k",
    environment: { OPENAI_BASE_URL: "https://models.example/v1" },
    fetchImpl: (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return Response.json({
        choices: [{ message: { content: "Διαχείριση κάβας" } }],
      });
    }) as unknown as typeof fetch,
  });

  expect(await titler("Asked: Γεια σου, χρειάζομαι βοήθεια με την κάβα")).toBe(
    "Διαχείριση κάβας",
  );
  const system = sent?.messages.find(
    (message) => message.role === "system",
  )?.content;
  expect(system).toContain("language the person wrote in");
  expect(system).toContain("no markdown");
});

describe("a first answer that is a failure", () => {
  test("is left out of what the title is made from (DT Lab, #83)", async () => {
    const { looksLikeFailure } = await import("../src/channels/summary");
    expect(
      looksLikeFailure(
        "Your Gmail sign-in has expired or was withdrawn. Connect Gmail again in Settings → Connected accounts, then ask again.",
      ),
    ).toBe(true);
    expect(looksLikeFailure("Δεν ήταν δυνατή η αποστολή του μηνύματος.")).toBe(
      true,
    );
    expect(
      looksLikeFailure("Here are the three orders that came in today."),
    ).toBe(false);
    expect(looksLikeFailure(`${"A long real answer. ".repeat(30)} error`)).toBe(
      false,
    );
  });
});
