import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { Message } from "@ag-ui/core";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { ChatTranscript } from "@/components/channels/chat-transcript";
import { AskedCard } from "@/lib/copilot/escalation-tool";
import { frameColleagueAnswer } from "../../shared/handoff-markers";
import { frameFiring } from "../../shared/routine-firing";

/**
 * The chat holds the messages, each in a box of its own, and one short line for the work of each turn.
 * No command, page or tool call is written between them (owner, v0.1.81).
 */
beforeAll(() => GlobalRegistrator.register({ url: "http://localhost/" }));
afterEach(() => {
  cleanup();
  localStorage.clear();
});
afterAll(() => GlobalRegistrator.unregister());

const user = (id: string, content = id): Message => ({
  id,
  role: "user",
  content,
});
const answer = (id: string, content = id): Message => ({
  id,
  role: "assistant",
  content,
});
const command = (id: string, result?: object): Message[] => [
  {
    id: `message-${id}`,
    role: "assistant",
    toolCalls: [
      {
        id,
        type: "function",
        function: {
          name: "computer_run_command",
          arguments: JSON.stringify({ command: `secret-command-${id}` }),
        },
      },
    ],
  },
  ...(result
    ? [
        {
          id: `result-${id}`,
          role: "tool" as const,
          toolCallId: id,
          content: JSON.stringify(result),
        },
      ]
    : []),
];
const worked = { ok: true, stdout: "printed", exitCode: 0 };
const refused = { ok: false, refused: true, reason: "A rule says no." };

type Props = Partial<Parameters<typeof ChatTranscript>[0]>;
const chat = (messages: Message[], props: Props = {}) =>
  render(
    <ChatTranscript
      messages={messages}
      steps={{ open: undefined, onOpen: () => undefined }}
      {...props}
    />,
  );

test("no command and nothing it printed is in the chat; the turn has one line that opens them", () => {
  const opened: string[] = [];
  const { container, getAllByRole } = chat(
    [
      user("ask", "How many files?"),
      ...command("a", worked),
      answer("on it", "One moment."),
      ...command("b", worked),
      answer("reply", "There are four files."),
    ],
    { steps: { open: undefined, onOpen: (turn) => opened.push(turn) } },
  );
  expect(container.textContent).toContain("One moment.");
  expect(container.textContent).toContain("There are four files.");
  expect(container.innerHTML).not.toContain("secret-command");
  expect(container.innerHTML).not.toContain("printed");

  const lines = getAllByRole("button", { name: /Show what was done/ });
  expect(lines).toHaveLength(1);
  expect(lines[0]?.textContent).toContain("Done · 2 steps");
  // A real button: the keyboard reaches it and Enter or Space presses it.
  expect(lines[0]?.tagName).toBe("BUTTON");
  fireEvent.click(lines[0] as HTMLElement);
  expect(opened).toEqual(["a"]);
});

test("while it works the line says so and is read out; the same line then says what became of it", () => {
  const start = [user("ask"), ...command("a")];
  const steps = { open: undefined, onOpen: () => undefined };
  const { getByRole, rerender } = render(
    <ChatTranscript busy messages={start} steps={steps} />,
  );
  const line = getByRole("button", { name: /Working…/ });
  expect(getByRole("status").contains(line)).toBe(true);
  rerender(
    <ChatTranscript
      messages={[user("ask"), ...command("a", worked), answer("reply")]}
      steps={steps}
    />,
  );
  expect(getByRole("button", { name: /Done · 1 step/ })).toBe(line);
});

test("a blocked, failed or unfinished step is named in words and the turn is not called done", () => {
  const { container } = chat([
    user("ask"),
    ...command("a", worked),
    ...command("b", refused),
    ...command("c", { ok: true, exitCode: 1 }),
    ...command("d"),
    answer("reply", "All finished!"),
  ]);
  const line = container.querySelector("[data-turn]")?.textContent;
  expect(line).toContain("4 steps");
  expect(line).toContain("1 step was blocked");
  expect(line).toContain("1 step did not work");
  expect(line).toContain("1 step did not finish");
  expect(line).not.toContain("Done");
});

test("a turn that ended with a reason, or that a person stopped, is not called done", () => {
  const messages = [user("ask"), ...command("a", worked), answer("half")];
  for (const props of [
    { stopped: "It stopped answering." },
    { cutShort: true },
  ]) {
    const { container } = chat(messages, props);
    expect(container.querySelector("[data-turn]")?.textContent).not.toContain(
      "Done",
    );
    cleanup();
  }
});

test("the line says it in Greek", () => {
  localStorage.setItem("arkagent.language", "el");
  const { container } = chat([
    user("ask"),
    ...command("a", worked),
    ...command("b", refused),
    answer("reply"),
  ]);
  const line = container.querySelector("[data-turn]")?.textContent;
  expect(line).toContain("2 βήματα");
  expect(line).toContain("1 βήμα αποκλείστηκε");
});

test("a turn of words alone has no line", () => {
  const { container } = chat([user("ask"), answer("reply")]);
  expect(container.querySelector("[data-turn]")).toBeNull();
});

test("the line tells a screen reader whether its steps are open", () => {
  const { container } = chat(
    [user("ask"), ...command("a", worked), answer("reply")],
    { steps: { open: "a", onOpen: () => undefined } },
  );
  expect(
    container.querySelector("[data-turn]")?.getAttribute("aria-expanded"),
  ).toBe("true");
});

/** The boxes of one row: an edge or a fill of its own, with round corners. */
const boxes = (row: Element | null) =>
  [...(row?.querySelectorAll<HTMLElement>("*") ?? [])].filter((element) =>
    [...element.classList].some((name) => name === "rounded-xl"),
  );

test("a person's and an employee's message, an error and a routine each stand in one box", () => {
  const { container } = chat(
    [
      user("ask", "How many?"),
      answer("reply", "Four."),
      user("routine", frameFiring("Count the files")),
      user("colleague", frameColleagueAnswer("Sales", "Two calls.")),
      answer("last", "Good."),
    ],
    { stopped: "It stopped answering." },
  );
  const row = (id: string) =>
    container.querySelector(`[data-message-id="${id}"]`);
  for (const id of ["ask", "reply", "routine", "colleague", "last"]) {
    expect([id, boxes(row(id)).length]).toEqual([id, 1]);
  }
  // Told apart by side and by fill, not by side alone.
  const fill = (id: string) =>
    row(id)?.querySelector("[data-slot=bubble]")?.getAttribute("data-variant");
  expect([fill("ask"), fill("reply")]).toEqual(["said", "card"]);
  const stopped = container.querySelector("[data-testid=transcript-stopped]");
  expect(stopped?.classList.contains("rounded-xl")).toBe(true);
});

test("a question for the person is a box with the whole question in it", () => {
  const { container } = render(
    <AskedCard
      asked={{ question: "Which bank?", why: "There are two." }}
      reachedNobody={false}
    />,
  );
  expect(boxes(container)).toHaveLength(1);
  expect(within(container).getByText("Which bank?")).toBeTruthy();
  expect(within(container).getByText("There are two.")).toBeTruthy();
  expect(container.querySelector("details")).toBeNull();
  cleanup();
  const lost = render(<AskedCard asked={undefined} reachedNobody />);
  expect(lost.container.textContent).toBe("This question reached nobody");
});
