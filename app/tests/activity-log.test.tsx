import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, render } from "@testing-library/react";
import { ActivityLog } from "@/components/computer/activity-log";
import {
  type ComputerActivity,
  clearActivity,
  recordActivity,
} from "@/lib/computers/activity";

/**
 * The Activity list says what became of a step (test lab: a command that a boundary blocked carried
 * the label "Ran" next to "Blocked"). A step that did not run never says that it did.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  cleanup();
  clearActivity("bot-1");
  localStorage.clear();
});
afterAll(() => GlobalRegistrator.unregister());

function show(entry: Omit<ComputerActivity, "id" | "at">): string {
  recordActivity("bot-1", { ...entry, threadId: "thread-1" });
  const { container } = render(
    <ActivityLog computerId="bot-1" threadId="thread-1" />,
  );
  return container.textContent ?? "";
}

test("a blocked command is Blocked, and does not say that it ran", () => {
  const text = show({
    kind: "command",
    subject: "curl http://192.168.1.1",
    output: "Blocked by a rule of this deployment.",
    refused: true,
  });
  expect(text).toContain("Blockedcurl http://192.168.1.1");
  expect(text).not.toMatch(/\bRan/);
});

test("a blocked file step does not say that the file was read, saved or listed", () => {
  for (const [kind, word] of [
    ["read_file", "Read"],
    ["write_file", "Saved"],
    ["list_files", "Listed"],
  ] as const) {
    const text = show({ kind, subject: "notes.md", output: "", refused: true });
    expect(text).toContain("Blocked");
    expect(text).not.toContain(word);
    cleanup();
    clearActivity("bot-1");
  }
});

test("a step that waits for approval, or never reached the computer, does not say that it ran", () => {
  const held = show({
    kind: "command",
    subject: "rm -r old",
    output: "This is waiting for the person to approve it in Requests.",
    held: true,
  });
  expect(held).toContain("Held for approval");
  expect(held).not.toMatch(/\bRan/);
  cleanup();
  clearActivity("bot-1");

  const unreachable = show({
    kind: "command",
    subject: "ls",
    output: "The assistant's computer could not be reached.",
    failed: true,
  });
  expect(unreachable).toContain("Did not work");
  expect(unreachable).not.toMatch(/\bRan/);
});

test("a command that ran says so, also when it ended with an error, and in Greek", () => {
  const text = show({
    kind: "command",
    subject: "ls /nope",
    output: "No such file",
    exitCode: 2,
  });
  expect(text).toContain("Ran");
  expect(text).toContain("Exit code 2.");
  cleanup();
  clearActivity("bot-1");
  localStorage.setItem("arkagent.language", "el");
  const greek = show({
    kind: "command",
    subject: "ls",
    output: "",
    refused: true,
  });
  expect(greek).toContain("Αποκλείστηκε");
  expect(greek).not.toContain("Blocked");
  expect(greek).not.toContain("Ran");
});
