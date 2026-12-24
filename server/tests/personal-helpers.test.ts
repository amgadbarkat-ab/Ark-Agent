/**
 * The short questions asked beside a run, and whose AI answers them.
 *
 * Each of the three carries what the person wrote or said. It goes to the AI they chose and to no
 * other; the deployment's own answers only for somebody who chose none.
 */
import { describe, expect, test } from "bun:test";
import type { ConnectionLanguageModel } from "../src/models/language-model";
import type { PersonalModel } from "../src/models/personal-text";
import { createIntentRouter } from "../src/routing/classify";
import { withPersonalCompleter } from "../src/routing/model";
import { withPersonalSummarizer } from "../src/voice/summary";

const thinking = (
  answer: string | Error | "never",
  asked: string[] = [],
): ConnectionLanguageModel =>
  ({
    specificationVersion: "v3",
    doGenerate: async ({ prompt }: { prompt: unknown }) => {
      asked.push(JSON.stringify(prompt));
      // One that does not listen to being stopped, either.
      if (answer === "never") return new Promise(() => {});
      if (answer instanceof Error) throw answer;
      return { content: [{ type: "text", text: answer }] };
    },
  }) as unknown as ConnectionLanguageModel;

/** The deployment's own AI, which counts how often it is asked. */
const deployment = () => {
  const asked: unknown[] = [];
  return {
    asked,
    ask: async (words: unknown) => {
      asked.push(words);
      return "the deployment's answer";
    },
  };
};

const who = { actorId: "ann", agentId: "sales" };

describe("a short question", () => {
  test("goes to the AI chosen for that employee and that person", async () => {
    const own = deployment();
    const asked: string[] = [];
    const looked: unknown[] = [];
    const complete = withPersonalCompleter(own.ask, async (...of) => {
      looked.push(of);
      return thinking("theirs", asked);
    });
    expect(await complete("which one?", who)).toBe("theirs");
    expect(looked).toEqual([["ann", "sales"]]);
    expect(asked[0]).toContain("which one?");
    expect(own.asked).toEqual([]);
  });

  test("goes to the deployment's for somebody who chose none", async () => {
    const own = deployment();
    const complete = withPersonalCompleter(own.ask, async () => undefined);
    expect(await complete("which one?", who)).toBe("the deployment's answer");
    expect(await complete("which one?")).toBe("the deployment's answer");
  });

  test("goes nowhere else when theirs fails, and its words are not repeated", async () => {
    const own = deployment();
    const broken: PersonalModel[] = [
      async () => thinking(new TypeError("bad key sk-secret")),
      async () => {
        throw new Error("could not be opened");
      },
    ];
    for (const personal of broken) {
      const failure = await withPersonalCompleter(own.ask, personal)(
        "which one?",
        who,
      ).catch((error: Error) => error.message);
      expect(failure).not.toBe("the deployment's answer");
      expect(failure).not.toContain("sk-secret");
    }
    expect(own.asked).toEqual([]);
  });

  test("is given up on at the time limit, whatever is slow", async () => {
    const own = deployment();
    const slow: PersonalModel[] = [
      async () => thinking("never"),
      () => new Promise(() => {}),
    ];
    for (const personal of slow) {
      const began = performance.now();
      await expect(
        withPersonalCompleter(own.ask, personal, 40)("which one?", who),
      ).rejects.toThrow();
      expect(performance.now() - began).toBeLessThan(1_000);
    }
    expect(own.asked).toEqual([]);
  });

  test("ends with the run it was asked for", async () => {
    const stop = new AbortController();
    const waiting = withPersonalCompleter(deployment().ask, async () =>
      thinking("never"),
    )("which one?", who, stop.signal);
    stop.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
  });
});

describe("who a message is for", () => {
  const roster = [
    { id: "general", name: "General", roleDescription: "Anything." },
    { id: "sales", name: "Sales", roleDescription: "Sells." },
  ];

  test("is asked of the person's AI, and is the default when it fails", async () => {
    const own = deployment();
    const looked: unknown[] = [];
    let model = thinking(
      JSON.stringify({ agentId: "sales", reason: "sells", confidence: 0.9 }),
    );
    const router = createIntentRouter({
      complete: withPersonalCompleter(own.ask, async (...of) => {
        looked.push(of);
        return model;
      }),
    });
    const route = () => router.route("Sell this", roster, "general", "ann");
    expect(await route()).toMatchObject({ agentId: "sales", undecided: null });

    model = thinking(new Error("down"));
    expect(await route()).toMatchObject({
      agentId: "general",
      fallback: true,
      undecided: "unreachable",
    });
    expect(looked).toEqual([
      ["ann", "general"],
      ["ann", "general"],
    ]);
    expect(own.asked).toEqual([]);
  });
});

describe("the summary of a spoken conversation", () => {
  const transcript = [
    { id: "1", role: "user" as const, text: "Plan the launch." },
  ];
  const where = { actorId: "ann", channelId: "channel-1" };
  const employeeOf = async (channelId: string) =>
    channelId === "channel-1" ? "sales" : undefined;

  test("is written by the AI chosen for the employee they spoke with", async () => {
    const own = deployment();
    const asked: string[] = [];
    const looked: unknown[] = [];
    const summarize = withPersonalSummarizer(
      own.ask,
      async (...of) => {
        looked.push(of);
        return thinking(" Planned the launch. ", asked);
      },
      employeeOf,
    );
    expect(await summarize(transcript, where)).toBe("Planned the launch.");
    expect(looked).toEqual([["ann", "sales"]]);
    expect(asked[0]).toContain("Plan the launch.");
    expect(own.asked).toEqual([]);
  });

  test("is not written by anybody else when that one fails or says nothing", async () => {
    const own = deployment();
    for (const answer of [new Error("down"), ""]) {
      await expect(
        withPersonalSummarizer(
          own.ask,
          async () => thinking(answer),
          employeeOf,
        )(transcript, where),
      ).rejects.toThrow();
    }
    expect(own.asked).toEqual([]);
  });

  test("is written by the deployment's for somebody who chose none", async () => {
    const own = deployment();
    expect(
      await withPersonalSummarizer(
        own.ask,
        async () => undefined,
        employeeOf,
      )(transcript, where),
    ).toBe("the deployment's answer");
  });
});
