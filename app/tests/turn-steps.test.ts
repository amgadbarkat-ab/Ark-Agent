import { expect, test } from "bun:test";
import type { VisibleChatItem } from "../src/components/channels/chat-messages";
import {
  type StepState,
  stepState,
  stepsByTurn,
  transcriptRows,
} from "../src/components/channels/turn-steps";
import { GALLERY as DECISIONS } from "../src/components/gallery/decisions";
import { GALLERY as FORMS } from "../src/components/gallery/form";

/**
 * The chat holds what people and employees said; what was done leaves one line per turn and is kept
 * in the Activity panel.
 */
type Step = Extract<VisibleChatItem, { kind: "tool" }>;

function step(
  id: string,
  name = "computer_run_command",
  result?: string,
  args = "{}",
): Step {
  return {
    kind: "tool",
    id,
    toolCall: { id, type: "function", function: { name, arguments: args } },
    ...(result === undefined ? {} : { result }),
  };
}
const ran = (id: string) => step(id, undefined, '{"ok":true,"exitCode":0}');
const said = (
  id: string,
  role: "user" | "assistant" = "assistant",
): VisibleChatItem => ({ kind: "text", id, role, text: id });

const rows = (
  items: VisibleChatItem[],
  options: Partial<Parameters<typeof transcriptRows>[1]> = {},
) => transcriptRows(items, { active: false, ...options });
const line = (...input: Parameters<typeof rows>) =>
  rows(...input).findLast((row) => row.kind === "turn");

test("steps leave the chat and one line per turn stands for them, after the answer", () => {
  const drawn = rows([
    said("ask", "user"),
    ran("one"),
    said("on it"),
    ran("two"),
    said("answer"),
    said("next", "user"),
    said("only words"),
    said("third", "user"),
    ran("three"),
    said("answer 3"),
  ]);
  expect(drawn.map((row) => row.id)).toEqual([
    "ask",
    "on it",
    "answer",
    "turn:one",
    "next",
    "only words",
    "third",
    "answer 3",
    "turn:three",
  ]);
  expect(drawn[3]).toMatchObject({ turn: "one", state: "done", steps: 2 });
});

test("the line keeps its place and its name while the turn goes on", () => {
  const working = line([said("ask", "user"), step("one")], { active: true });
  expect(working).toMatchObject({ id: "turn:one", state: "working" });
  const answering = [
    said("ask", "user"),
    ran("one"),
    step("two"),
    said("answer"),
  ];
  expect(line(answering, { active: true })).toMatchObject({
    id: "turn:one",
    state: "working",
  });
});

test("a turn is Done only when an answer came after steps that all worked", () => {
  const ask = said("ask", "user");
  expect(line([ask, ran("one"), said("answer")])?.state).toBe("done");
  // No answer after the last step.
  expect(line([ask, said("I will look"), ran("one")])?.state).toBe("ended");
  // The turn ended with a reason, or a person stopped it.
  expect(
    line([ask, ran("one"), said("answer")], { cutShort: true })?.state,
  ).toBe("ended");
  // One step was blocked, however confident the answer.
  expect(
    line([
      ask,
      ran("one"),
      step("two", undefined, '{"ok":false,"refused":true}'),
      said("answer"),
    ]),
  ).toMatchObject({ state: "ended", steps: 2, blocked: 1 });
});

test("an earlier turn that ended badly does not change with a later one", () => {
  const items = [
    said("ask", "user"),
    step("one"),
    said("again", "user"),
    ran("two"),
    said("answer"),
  ];
  const lines = rows(items, { active: true }).filter(
    (row) => row.kind === "turn",
  );
  expect(lines).toMatchObject([
    { turn: "one", state: "ended", stopped: 1 },
    { turn: "two", state: "working" },
  ]);
});

test("while a card, a secret or help from the person is needed, the line says who is waited for", () => {
  const ask = said("ask", "user");
  for (const { name } of [...DECISIONS, ...FORMS]) {
    const drawnTools = new Set([name]);
    const card = (result?: string) => [
      ask,
      ran("one"),
      step("card", name, result),
    ];
    expect(line(card(), { active: true, drawnTools })?.state).toBe("waiting");
    expect(line(card("{}"), { active: true, drawnTools })?.state).toBe(
      "working",
    );
    expect(line(card(), { drawnTools })?.state).not.toBe("waiting");
  }
  for (const name of ["computer_request_secret", "computer_request_help"]) {
    expect(line([ask, step("one", name)], { active: true })?.state).toBe(
      "waiting",
    );
  }
});

test("what an employee draws for the person stays in the chat, also when a step has a drawing of its own", () => {
  const drawnTools = new Set([
    "ask_person",
    "showChart",
    "computer_run_command",
    "message_bot",
  ]);
  const items = [
    said("ask", "user"),
    ran("one"),
    step("question", "ask_person", "Put to you"),
    step("chart", "showChart", "It is now on screen for the person."),
    step("hop", "message_bot", "Handed to Sales."),
  ];
  expect(rows(items, { drawnTools }).map((row) => row.id)).toEqual([
    "ask",
    "question",
    "chart",
    "turn:one",
  ]);
  expect(
    stepsByTurn(items, drawnTools).map((turn) => turn.map((item) => item.id)),
  ).toEqual([["one", "hop"]]);
});

test("a connected service's results keep their place in the chat, and the call is still a step", () => {
  const mail = step("mail", "mcp__google-gmail__search_messages", "…");
  const drawn = rows([said("ask", "user"), mail, said("answer")]);
  expect(drawn.map((row) => [row.kind, row.id])).toEqual([
    ["text", "ask"],
    ["extra", "mail"],
    ["text", "answer"],
    ["turn", "turn:mail"],
  ]);
});

test("the steps are given turn by turn, and the last turn is there also without any", () => {
  const items = [
    said("ask", "user"),
    ran("one"),
    ran("two"),
    said("again", "user"),
    said("answer"),
  ];
  expect(stepsByTurn(items).map((turn) => turn.map((item) => item.id))).toEqual(
    [["one", "two"], []],
  );
});

test("the server's own words for a call that waits for a yes are known here", async () => {
  const read = (path: string) =>
    Bun.file(`${import.meta.dir}/../../server/src/${path}`).text();
  for (const [path, openings] of [
    ["plugins/call-outcome.ts", ["Waiting for approval."]],
    ["phone-line/call-tool.ts", ["Asked the person."]],
    ["agents/team-tools.ts", ["Asked your owner."]],
  ] as const) {
    const source = await read(path);
    for (const opening of openings) {
      expect([path, source.includes(opening)]).toEqual([path, true]);
      expect(stepState(step(opening, "any", `${opening} More.`), false)).toBe(
        "held",
      );
    }
  }
});

test("a step that did not happen, or did not work, is never counted as done", () => {
  const cases: [string, string | undefined, StepState][] = [
    ["computer_run_command", '{"ok":true,"exitCode":0,"stdout":"a"}', "done"],
    ["computer_run_command", '{"ok":true,"exitCode":2}', "failed"],
    ["computer_run_command", '{"ok":true,"timedOut":true}', "stopped"],
    ["computer_run_command", '{"ok":false,"refused":true}', "blocked"],
    ["computer_run_command", '{"ok":false,"held":true}', "held"],
    ["computer_run_command", '{"ok":false,"stopped":true}', "stopped"],
    ["computer_navigate", '{"ok":false,"reason":"No answer"}', "failed"],
    ["computer_navigate", "Error: Failed", "failed"],
    [
      "computer_click",
      '{"ok":true,"blocked":"blocked: private network address"}',
      "blocked",
    ],
    [
      "computer_navigate",
      '{"ok":false,"reason":"blocked: private network address (10.0.0.1)."}',
      "blocked",
    ],
    ["mcp__crm__find", "Three customers", "done"],
    ["mcp__crm__find", '"Refused. A rule does not allow this."', "blocked"],
    ["mcp__crm__send", '"Waiting for approval. It is in Requests."', "held"],
    ["place_call", "Asked the person. Nothing is dialled until they", "held"],
    [
      "change_colleague",
      "Asked your owner. Sales's instructions are unchanged",
      "held",
    ],
    ["mcp__crm__find", "The vendor reported an error: 500", "failed"],
    ["mcp__crm__send", '{"success":false}', "failed"],
    ["mcp__crm__send", '{"error":{"code":500}}', "failed"],
    ["mcp__crm__send", '{"error":"No such customer"}', "failed"],
    ["mcp__crm__send", '{"error":null,"success":true}', "done"],
    ["mcp__crm__send", '{"error":""}', "done"],
    ["mcp__crm__send", '{"errors":[]}', "done"],
    ["bash", "exit status 1: permission denied", "failed"],
    ["bash", "The command exited with 2.\nNo such file", "failed"],
    ["bash", "exit status 0", "done"],
    ["bash", "The command exited with 0.\nok", "done"],
    ["mcp__crm__find", "That tool could not be called: timeout", "failed"],
    [
      "mcp__crm__find",
      "This tool has now given the same error 3 times in a row.",
      "failed",
    ],
    ["mcp__crm__find", '{"isError":true}', "failed"],
    ["message_bot", "Handed to Sales.", "done"],
    ["team_ask", "There is no such colleague.", "blocked"],
    [
      "mcp__crm__find",
      "This call produced no result: the surface was interrupted before it could answer.",
      "stopped",
    ],
    ["mcp__crm__find", undefined, "stopped"],
  ];
  for (const [name, result, expected] of cases) {
    expect([
      name,
      result,
      stepState(step(`${name} ${result}`, name, result), false),
    ]).toEqual([name, result, expected]);
  }
  expect(stepState(step("x"), true)).toBe("running");
});
