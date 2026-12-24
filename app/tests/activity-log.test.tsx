import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { Message } from "@ag-ui/core";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ActivityLog } from "@/components/computer/activity-log";
import {
  forgetConversation,
  publishConversation,
} from "@/lib/channels/conversation-log";
import { HANDED_OVER } from "@/lib/copilot/markers";

/**
 * The Activity list keeps every step that left the chat, and says what became of each (test lab: a
 * command that a boundary blocked carried the label "Ran" next to "Blocked"). A step that did not run
 * never says that it did.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  cleanup();
  forgetConversation("thread-1");
  forgetConversation("thread-2");
  localStorage.clear();
});
afterAll(() => GlobalRegistrator.unregister());

let made = 0;
type Call = { name: string; args?: object; result?: object | string };

const asked = (content = "Please do it"): Message => ({
  id: `ask-${++made}`,
  role: "user",
  content,
});

function called({ name, args = {}, result }: Call, id = `call-${++made}`) {
  const messages: Message[] = [
    {
      id: `message-${id}`,
      role: "assistant",
      toolCalls: [
        {
          id,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
  ];
  if (result !== undefined) {
    messages.push({
      id: `result-${id}`,
      role: "tool",
      toolCallId: id,
      content: typeof result === "string" ? result : JSON.stringify(result),
    });
  }
  return messages;
}

function publish(messages: Message[], active = false, threadId = "thread-1") {
  publishConversation(threadId, { messages, active, drawnTools: new Set() });
}

function show(call: Call, active = false): string {
  publish([asked(), ...called(call)], active);
  const { container } = render(<ActivityLog threadId="thread-1" />);
  return container.textContent ?? "";
}

test("a blocked command is Blocked, and does not say that it ran", () => {
  const text = show({
    name: "computer_run_command",
    args: { command: "curl http://192.168.1.1" },
    result: {
      ok: false,
      refused: true,
      reason: "Blocked by a rule of this deployment.",
    },
  });
  expect(text).toContain("Blocked curl http://192.168.1.1");
  expect(text).toContain("Blocked by a rule of this deployment.");
  expect(text).not.toMatch(/\bRan/);
});

test("a blocked file step does not say that the file was read, saved or listed", () => {
  for (const [name, word] of [
    ["computer_read_file", "Read"],
    ["computer_write_file", "Saved"],
    ["computer_list_files", "Listed"],
  ] as const) {
    const text = show({
      name,
      args: { path: "notes.md" },
      result: { ok: false, refused: true },
    });
    expect(text).toContain("Blocked notes.md");
    expect(text).toContain("A boundary refused it.");
    expect(text).not.toContain(word);
    cleanup();
  }
});

test("a step that waits for approval, or never reached the computer, does not say that it ran", () => {
  const held = show({
    name: "computer_run_command",
    args: { command: "rm -r old" },
    result: {
      ok: false,
      held: true,
      reason: "This is waiting for the person to approve it in Requests.",
    },
  });
  expect(held).toContain("Held for approval");
  expect(held).not.toMatch(/\bRan/);
  cleanup();

  const unreachable = show({
    name: "computer_run_command",
    args: { command: "ls" },
    result: {
      ok: false,
      reason: "The assistant's computer could not be reached.",
    },
  });
  expect(unreachable).toContain("Did not work");
  expect(unreachable).toContain("could not be reached");
  expect(unreachable).not.toMatch(/\bRan/);
});

test("a command that ran says so, also when it ended with an error, and in Greek", () => {
  const text = show({
    name: "computer_run_command",
    args: { command: "ls /nope" },
    result: { ok: true, stderr: "No such file", exitCode: 2 },
  });
  expect(text).toContain("Ran ls /nope");
  expect(text).toContain("No such file");
  expect(text).toContain("Exit code 2.");
  cleanup();
  localStorage.setItem("arkagent.language", "el");
  const greek = show({
    name: "computer_run_command",
    args: { command: "ls" },
    result: { ok: false, refused: true },
  });
  expect(greek).toContain("Αποκλείστηκε");
  expect(greek).not.toContain("Blocked");
  expect(greek).not.toContain("Ran");
});

test("a page, a connected service and a colleague that were refused do not read as done", () => {
  const page = show({
    name: "computer_click",
    result: {
      ok: true,
      blocked: "blocked: private network address (10.0.0.1)",
    },
  });
  expect(page).toContain("Blocked Click on page");
  expect(page).toContain("Blocked: private network address.");
  expect(page).not.toContain("Clicked");
  cleanup();

  const service = show({
    name: "mcp__crm__delete_customer",
    result: JSON.stringify("Refused. Nobody may delete a customer."),
  });
  expect(service).toContain("Blocked Delete customer crm");
  expect(service).toContain("Nobody may delete a customer.");
  expect(service).not.toContain("Refused.");
  cleanup();

  const colleague = show({
    name: "team_ask",
    args: { colleague: "Sales", task: "Call them" },
    result: "There is no such colleague.",
  });
  expect(colleague).toContain("Blocked Ask Sales Call them");
  expect(colleague).not.toContain("Asked");
});

test("a step without an answer is in progress while the turn goes on, and not completed after it", () => {
  const call = {
    name: "computer_navigate",
    args: { url: "https://a.example" },
  };
  expect(show(call, true)).toContain("In progress Open page a.example");
  cleanup();
  const after = show(call);
  expect(after).toContain("Not completed Open page a.example");
  expect(after).not.toContain("Opened");
});

test("nothing is lost: what a service or a colleague answered is there when it is opened", async () => {
  publish([
    asked(),
    ...called({
      name: "mcp__crm__find_customer",
      result: JSON.stringify("Three customers in Patras"),
    }),
    ...called({
      name: "message_bot",
      args: { bot: "Sales", task: "Call them", expecting: "A date" },
      result: `${HANDED_OVER}Sales.`,
    }),
  ]);
  const { container, findByText } = render(<ActivityLog threadId="thread-1" />);
  expect(container.textContent).toContain("Asked Sales Call them");
  expect(container.textContent).toContain("Wanted back: A date");
  const answer = container.querySelectorAll("details")[1];
  if (!answer) throw new Error("no answer to open");
  await act(async () => {
    answer.open = true;
    fireEvent(answer, new Event("toggle"));
  });
  await findByText("Three customers in Patras");
});

test("what was typed in a field, and what was written in a file, is never shown", () => {
  publish([
    asked(),
    ...called({
      name: "computer_type",
      args: { ref: "e4", text: "hunter2" },
      result: { ok: true, element: { name: "Card number" } },
    }),
    ...called({
      name: "computer_write_file",
      args: { path: "notes.md", contents: "the-contents" },
      result: { ok: true, bytes: 12 },
    }),
  ]);
  const { container } = render(<ActivityLog threadId="thread-1" />);
  expect(container.textContent).toContain("Filled in field Card number");
  expect(container.textContent).toContain("Saved notes.md");
  expect(container.textContent).toContain("12 bytes");
  expect(container.innerHTML).not.toContain("hunter2");
  expect(container.innerHTML).not.toContain("the-contents");
});

test("only a real web address becomes a link", () => {
  show({
    name: "computer_navigate",
    result: { ok: true, url: "https://a.example/", title: "A page" },
  });
  expect(document.querySelector("a")?.href).toBe("https://a.example/");
  cleanup();
  show({
    name: "computer_navigate",
    args: { url: "javascript:alert(1)" },
    result: { ok: true, url: "javascript:alert(1)", title: "A page" },
  });
  expect(document.querySelector("a")).toBeNull();
});

test("a conversation shows what was done in it, newest first, and nothing from another one", () => {
  const command = (word: string) =>
    called({
      name: "computer_run_command",
      args: { command: word },
      result: { ok: true, stdout: "", exitCode: 0 },
    });
  publish([asked(), ...command("first"), ...command("second")]);
  publish([asked(), ...command("elsewhere")], false, "thread-2");
  const { container } = render(<ActivityLog threadId="thread-1" />);
  expect(
    [...container.querySelectorAll("code")].map((each) => each.textContent),
  ).toEqual(["second", "first"]);
  cleanup();
  const empty = render(<ActivityLog threadId="never-opened" />);
  expect(empty.container.textContent).toContain("Nothing yet.");
});

test("one turn can be shown alone, from its beginning; a turn that is gone shows the conversation", () => {
  const command = (word: string) =>
    called(
      {
        name: "computer_run_command",
        args: { command: word },
        result: { ok: true, stdout: "", exitCode: 0 },
      },
      word,
    );
  publish([
    asked(),
    ...command("one"),
    ...command("two"),
    asked(),
    ...command("three"),
  ]);
  const commands = (turn: string) => {
    const { container } = render(
      <ActivityLog threadId="thread-1" turn={turn} />,
    );
    const found = [...container.querySelectorAll("code")];
    cleanup();
    return found.map((each) => each.textContent);
  };
  expect(commands("one")).toEqual(["one", "two"]);
  expect(commands("three")).toEqual(["three"]);
  expect(commands("gone")).toEqual(["three", "two", "one"]);
});

test("a long conversation starts with its newest steps, and the rest are one press away", () => {
  const steps = Array.from({ length: 60 }, (_, index) =>
    called({
      name: "computer_run_command",
      args: { command: `command-${index}` },
      result: { ok: true, stdout: "", exitCode: 0 },
    }),
  );
  publish([asked(), ...steps.flat()]);
  const { container, getByRole } = render(<ActivityLog threadId="thread-1" />);
  expect(container.querySelectorAll("li")).toHaveLength(50);
  expect(container.querySelector("code")?.textContent).toBe("command-59");
  fireEvent.click(getByRole("button", { name: "Show 10 earlier steps" }));
  expect(container.querySelectorAll("li")).toHaveLength(60);
});

test("a time stands only beside what happened while the conversation was open", () => {
  const before = called({
    name: "computer_run_command",
    args: { command: "before" },
    result: { ok: true, stdout: "", exitCode: 0 },
  });
  publish([asked(), ...before]);
  const { container } = render(<ActivityLog threadId="thread-1" />);
  const times = () =>
    [...container.querySelectorAll("li")].map((row) =>
      /\d{1,2}:\d{2}:\d{2}/.test(row.textContent ?? ""),
    );
  expect(times()).toEqual([false]);
  act(() =>
    publish(
      [
        asked(),
        ...before,
        asked(),
        ...called({
          name: "computer_run_command",
          args: { command: "now" },
          result: { ok: true, stdout: "", exitCode: 0 },
        }),
      ],
      true,
    ),
  );
  expect(times()).toEqual([true, false]);
});
