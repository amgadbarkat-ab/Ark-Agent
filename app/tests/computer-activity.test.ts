import { describe, expect, test } from "bun:test";
import { outputOf } from "../src/lib/copilot/computer-tools";

/**
 * What a Bot did on its computer, other than browse.
 *
 * The screen said what it was looking at and nothing said what it was doing: a shell command was one
 * grey line with the output nowhere, so a person watching a Bot work on a machine holding their
 * logins had to take the model's word for what it printed.
 *
 * `outputOf` is the part that reads a result, and it is the part that gets it wrong: it looked for
 * `contents` on a file read, which is the name on the way in rather than the way back, and the pane
 * said "It printed nothing" about a file the Bot had just read out loud. These pin the field names.
 */

describe("reading what a call printed", () => {
  test("a command is its stdout", () => {
    expect(outputOf({ ok: true, stdout: "ripgrep 14.1.0\n", stderr: "" })).toBe(
      "ripgrep 14.1.0\n",
    );
  });

  test("a failing command keeps its stderr, which is the whole message", () => {
    expect(
      outputOf({
        ok: true,
        stdout: "",
        stderr: "ls: cannot access '/nope'",
        exitCode: 2,
      }),
    ).toBe("ls: cannot access '/nope'");
  });

  test("both streams, in the order a terminal shows them", () => {
    expect(outputOf({ ok: true, stdout: "one", stderr: "and a warning" })).toBe(
      "one\nand a warning",
    );
  });

  test("a file read is its text", () => {
    // `text`, not `contents`. `contents` is the field on the way in, and reading it back gave an
    // empty pane for a file that had just been read.
    expect(outputOf({ ok: true, path: "notes.md", text: "hello" })).toBe(
      "hello",
    );
  });

  test("a listing marks folders the way a terminal does", () => {
    expect(
      outputOf({
        ok: true,
        entries: [
          { path: "notes", kind: "folder" },
          { path: "notes.md", kind: "file", bytes: 5 },
        ],
      }),
    ).toBe("notes/\nnotes.md  5 bytes");
  });

  test("a refusal is its reason, which is the useful part", () => {
    expect(
      outputOf({ ok: false, refused: true, reason: "A boundary said no." }),
    ).toBe("A boundary said no.");
  });

  test("something with none of those fields gives nothing rather than a guess", () => {
    // The pane then says the call printed nothing, which is honest. Inventing a summary from an
    // unrecognised shape is how a view starts lying about what happened.
    expect(outputOf({ ok: true })).toBe("");
  });
});
