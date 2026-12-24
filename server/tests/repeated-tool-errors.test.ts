/**
 * A model that gets the same error from the same tool again and again in one run is told to stop, in
 * words that say what to do instead. A tool that then works is never held back.
 */
import { expect, test } from "bun:test";
import type { PluginStore } from "../src/plugins/store";
import { grantedTools } from "../src/plugins/tools";

type Answer = { text: string; isError: boolean };

/** Two tools whose answers are the given ones, in turn. */
async function toolsAnswering(answers: Answer[]) {
  const left = [...answers];
  const tool = (ref: string) => ({
    toolName: `mcp__${ref.replace("/", "__")}`,
    ref,
    description: "",
    inputSchema: { type: "object" },
  });
  const [rows, price] = await grantedTools({
    store: {
      callTool: async () => ({ ...left.shift(), truncated: false }),
      listForAgent: async () => ({
        tools: [tool("files/find_rows"), tool("prices/find_price")],
      }),
    } as unknown as PluginStore,
    botId: "general-assistant",
    actorId: "usr_1",
  });
  if (!rows?.executeInRun || !price?.executeInRun) throw new Error("no tools");
  return { rows: rows.executeInRun, price: price.executeInRun };
}

const noFile = (name: string): Answer => ({
  text: `There is no data file called “${name}”. The files are: north, south.`,
  isError: true,
});
const STOP = "Do not call it again";

test("the third error of the same kind says to stop, and no longer repeats the list", async () => {
  const { rows } = await toolsAnswering([
    noFile("a.csv"),
    noFile("b.csv"),
    noFile("c"),
    noFile("d"),
  ]);
  const run = { runId: "run_stop" };
  expect(await rows({}, run)).toContain("north, south");
  expect(await rows({}, run)).not.toContain(STOP);
  for (const said of [await rows({}, run), await rows({}, run)]) {
    expect(said).toContain(STOP);
    expect(said).toContain("what you could not check");
    expect(said).not.toContain("north, south");
  }
});

test("another kind of error, another tool, another run and a success each start from nothing", async () => {
  const same = noFile("a");
  const { rows, price } = await toolsAnswering([
    same,
    same,
    { text: "Say what to look for.", isError: true },
    same,
    same,
    { text: "LAMP,4", isError: false },
    same,
    same,
    same,
    same,
  ]);
  const run = { runId: "run_reset" };
  const said: string[] = [];
  for (let call = 0; call < 8; call++) said.push(await rows({}, run));
  said.push(await price({}, run));
  said.push(await rows({}, { runId: "run_other" }));
  expect(said.filter((text) => text.includes(STOP))).toEqual([]);
  expect(said[5]).toBe("LAMP,4");
});
