import { describe, expect, test } from "bun:test";
import { RUN_LIMITS_PROP, runLimitsOf, withRunLimits } from "./run-limits";

const NOTE = "[Note from ArkAgent]";

describe("reading the note a run carries", () => {
  test("a run without one, or with something else in its place, has none", () => {
    expect(runLimitsOf(undefined)).toBeUndefined();
    expect(runLimitsOf({})).toBeUndefined();
    expect(runLimitsOf({ [RUN_LIMITS_PROP]: 4 })).toBeUndefined();
    expect(runLimitsOf({ [RUN_LIMITS_PROP]: "  " })).toBeUndefined();
    expect(runLimitsOf({ [RUN_LIMITS_PROP]: NOTE })).toBe(NOTE);
  });
});

describe("where the note goes", () => {
  const history = [
    { role: "system", content: "You are Ada." },
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hi" },
  ];

  test("at the end of the message being answered, and everything before it is untouched", () => {
    const messages = [...history, { role: "user", content: "Call them" }];
    const sent = withRunLimits(messages, NOTE);
    // The same objects: what a provider has cached in front of the note is byte for byte the same.
    expect(sent.slice(0, 3)).toEqual(messages.slice(0, 3));
    for (const index of [0, 1, 2]) expect(sent[index]).toBe(messages[index]);
    expect(sent[3]).toEqual({
      role: "user",
      content: `Call them\n\n${NOTE}`,
    });
    expect(messages[3]?.content).toBe("Call them");
  });

  test("after a tool's result, at the end of that result", () => {
    const messages = [
      ...history,
      { role: "user", content: "Look it up" },
      { role: "assistant", content: "" },
      { role: "tool", content: "found" },
    ];
    const sent = withRunLimits(messages, NOTE);
    expect(sent[3]).toBe(messages[3]);
    expect(sent[5]?.content).toBe(`found\n\n${NOTE}`);
  });

  test("beside an attached file, as a part of its own", () => {
    const messages: { role: string; content: unknown }[] = [
      { role: "user", content: [{ type: "text", text: "Read this" }] },
    ];
    expect(withRunLimits(messages, NOTE)[0]?.content).toEqual([
      { type: "text", text: "Read this" },
      { type: "text", text: NOTE },
    ]);
  });

  test("no note, or nothing to answer, changes nothing", () => {
    expect(withRunLimits(history, undefined)).toBe(history);
    const quiet = [{ role: "system", content: "You are Ada." }];
    expect(withRunLimits(quiet, NOTE)).toBe(quiet);
  });
});
