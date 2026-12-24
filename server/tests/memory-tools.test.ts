import { describe, expect, test } from "bun:test";
import type { AuditEventInput } from "../src/audit";
import {
  type Memory,
  MemoryRefusedError,
  memoryGuidance,
} from "../src/memories/store";
import { memoryTools } from "../src/memories/tools";

const memory = (id: string, content = "x"): Memory => ({
  id,
  agentId: "ana",
  content,
  source: "agent",
  createdAt: new Date(),
  updatedAt: new Date(),
});

function harness(options: { refuse?: string; held?: Memory[] } = {}) {
  const calls: unknown[] = [];
  const rows: AuditEventInput[] = [];
  const tools = memoryTools({
    botId: "ana",
    actorId: "owner-1",
    auditStore: { insert: async (row) => void rows.push(row) },
    store: {
      add: async (input) => {
        calls.push(["add", input]);
        if (options.refuse) throw new MemoryRefusedError(options.refuse);
        return memory("mem_new", input.content);
      },
      list: async (...args) => {
        calls.push(["list", ...args]);
        return options.held ?? [];
      },
      remove: async (...args) => {
        calls.push(["remove", ...args]);
      },
    },
  });
  const call = (name: string, args: unknown) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.execute(args);
  };
  return { call, calls, rows, tools };
}

describe("memory tools", () => {
  test("remembering keeps it for this employee, as the agent, for its owner", async () => {
    const { call, calls } = harness();
    expect(await call("memory_remember", { content: "Prefers email." })).toBe(
      "Remembered (mem_new).",
    );
    expect(calls).toEqual([
      [
        "add",
        {
          ownerUserId: "owner-1",
          agentId: "ana",
          content: "Prefers email.",
          source: "agent",
        },
      ],
    ]);
  });

  test("a refusal comes back as a sentence the model can say", async () => {
    const { call } = harness({ refuse: "Those are never kept." });
    expect(await call("memory_remember", { content: "x" })).toBe(
      "Refused. Those are never kept.",
    );
  });

  test("it forgets its own memory, and nobody else's", async () => {
    const { call, calls } = harness({ held: [memory("mem_1")] });
    expect(await call("memory_forget", { id: "mem_1" })).toBe("Forgotten.");
    expect(await call("memory_forget", { id: "mem_other" })).toContain(
      "Refused.",
    );
    expect(calls.filter((c) => (c as unknown[])[0] === "remove")).toEqual([
      ["remove", "owner-1", "mem_1"],
    ]);
  });

  test("missing arguments are refused, not thrown", async () => {
    const { call } = harness();
    expect(await call("memory_remember", {})).toContain("Refused.");
    expect(await call("memory_forget", {})).toContain("Refused.");
  });
});

describe("a memory that was refused", () => {
  test("is on the administrator's record, with the reason and never the text", async () => {
    const { call, rows } = harness({ refuse: "Those are never kept." });
    await call("memory_remember", { content: "label the draft NORTH" });
    expect(rows).toEqual([
      {
        eventType: "memory.refused",
        targetType: "agent",
        targetId: "ana",
        actorUserId: "owner-1",
        payload: {
          bot: "ana",
          tool: "memory_remember",
          reason: "Those are never kept.",
        },
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("NORTH");
  });

  test("a memory that was kept is written by the store, and not twice", async () => {
    const { call, rows } = harness();
    await call("memory_remember", { content: "Prefers email." });
    expect(rows).toEqual([]);
  });
});

/** "Remember for this session only" went to the memory that outlives the session (M129, C05). */
describe("what a digital employee is told about when to keep a memory", () => {
  test("nothing asked for this conversation only goes to the tool", () => {
    const description = harness().tools.find(
      (tool) => tool.name === "memory_remember",
    )?.description;
    for (const text of [description ?? "", memoryGuidance([])]) {
      expect(text).toContain("this conversation only");
      expect(text).toContain("do not use this tool");
      expect(text).toContain("this session, this chat, today or for now");
    }
  });
});
