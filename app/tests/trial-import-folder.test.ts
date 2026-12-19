/**
 * A signed trial file in the desktop's import folder reaches the server with the administrator's own
 * session (Eurodiagnosi, 18 Dec 2026). Since sign-in per person (v0.1.54) the desktop's background
 * pick-up carried no session, the server answered 401 every time, and the file never went in.
 */
import { describe, expect, test } from "bun:test";
import { handOverWaitingTrialFiles } from "@/lib/trial/import-folder";

type Call = { command: string; args: unknown };

function desktop(files: { file: string; text: string }[]) {
  const calls: Call[] = [];
  const invoke = async (command: string, args?: unknown) => {
    calls.push({ command, args });
    if (command === "plugin:ark-trial|waiting_trial_files") return files;
    if (command === "plugin:ark-trial|trial_file_answered") return null;
    throw new Error(`unknown command ${command}`);
  };
  return { invoke, calls };
}

const answered = (calls: Call[]) =>
  calls
    .filter((call) => call.command === "plugin:ark-trial|trial_file_answered")
    .map((call) => call.args);

describe("handing a waiting trial file to the server", () => {
  test("each waiting file goes to the server, and the desktop is told what the server said", async () => {
    const { invoke, calls } = desktop([
      { file: "eurodiagnosi.arktrial", text: '{"format":"arktrial/1"}' },
    ]);
    const posted: string[] = [];
    const imported = await handOverWaitingTrialFiles({
      invoke,
      post: async (text) => {
        posted.push(text);
        return { status: 200, answer: '{"changed":true}' };
      },
    });
    expect(posted).toEqual(['{"format":"arktrial/1"}']);
    expect(answered(calls)).toEqual([
      {
        file: "eurodiagnosi.arktrial",
        status: 200,
        answer: '{"changed":true}',
      },
    ]);
    expect(imported).toBe(1);
  });

  test("a refusal is passed on with the server's words; a file not taken counts as not imported", async () => {
    const { invoke, calls } = desktop([
      { file: "a.arktrial", text: "A" },
      { file: "b.arktrial", text: "B" },
    ]);
    const imported = await handOverWaitingTrialFiles({
      invoke,
      post: async (text) =>
        text === "A"
          ? { status: 400, answer: '{"error":"Another customer\'s trial."}' }
          : { status: 200, answer: '{"changed":false}' },
    });
    expect(answered(calls)).toEqual([
      {
        file: "a.arktrial",
        status: 400,
        answer: '{"error":"Another customer\'s trial."}',
      },
      { file: "b.arktrial", status: 200, answer: '{"changed":false}' },
    ]);
    expect(imported).toBe(1);
  });

  test("a server that cannot be reached is told to the desktop as status 0, so the file stays", async () => {
    const { invoke, calls } = desktop([{ file: "a.arktrial", text: "A" }]);
    const imported = await handOverWaitingTrialFiles({
      invoke,
      post: async () => {
        throw new Error("offline");
      },
    });
    expect(answered(calls)).toEqual([
      { file: "a.arktrial", status: 0, answer: "" },
    ]);
    expect(imported).toBe(0);
  });

  test("outside the desktop, or in a desktop without the command, nothing happens", async () => {
    expect(await handOverWaitingTrialFiles({ invoke: undefined })).toBe(0);
    const imported = await handOverWaitingTrialFiles({
      invoke: async () => {
        throw new Error(
          "Command plugin:ark-trial|waiting_trial_files not found",
        );
      },
      post: async () => {
        throw new Error("must not be called");
      },
    });
    expect(imported).toBe(0);
  });

  test("anything but a list of files from the desktop is ignored", async () => {
    let posted = 0;
    const imported = await handOverWaitingTrialFiles({
      invoke: async () => [{ file: 1, text: null }, "x", null],
      post: async () => {
        posted++;
        return { status: 200, answer: "{}" };
      },
    });
    expect(posted).toBe(0);
    expect(imported).toBe(0);
  });
});
