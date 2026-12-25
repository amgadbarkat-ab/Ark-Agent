import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  outgoingRules,
  phoneRules,
  type SpeechSocket,
  startCallBridge,
} from "../src/phone-line/bridge";

/** A call carries out the tools it was given, whatever the speech service asks for. */
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function call(outgoing: boolean) {
  const relayed: Record<string, unknown>[] = [];
  const sent: Record<string, unknown>[] = [];
  const records: Record<string, unknown>[] = [];
  const socket: SpeechSocket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (data: string) => void sent.push(JSON.parse(data)),
    close: () => {},
  };
  const bridge = startCallBridge({
    callId: "CA1",
    from: "+302101234567",
    model: "speech",
    apiKey: "k",
    voice: "marin",
    instructions: "x",
    greeting: "Καλημέρα",
    blockAmka: false,
    afterHours: false,
    ...(outgoing ? { outgoing: true } : {}),
    relay: (message) => void relayed.push(message),
    connect: () => socket,
    onEnd: (record) => void records.push(record),
  });
  socket.onopen?.();
  return {
    bridge,
    records,
    relayed: () => relayed.map((message) => message.type),
    /** What the speech service was offered. */
    offered: () => {
      const session = sent.find((event) => event.type === "session.update")
        ?.session as { tools: { name: string }[] } | undefined;
      return session?.tools.map((tool) => tool.name);
    },
    /** The service asks for a tool; answers with what it was told back. */
    asks: (name: string, args: Record<string, unknown>) => {
      const before = sent.length;
      socket.onmessage?.({
        data: JSON.stringify({
          type: "response.function_call_arguments.done",
          name,
          call_id: `call-${name}`,
          arguments: JSON.stringify(args),
        }),
      });
      return JSON.stringify(sent.slice(before));
    },
  };
}

const CALLBACK = { name: "Anna", reason: "The delivery" };

describe("the tools of a phone call", () => {
  test("an outgoing call puts nobody through and takes no callback", () => {
    const { bridge, records, relayed, offered, asks } = call(true);
    expect(offered()).toEqual(["end_call"]);

    expect(asks("hand_over", { reason: "wants a person" })).toContain(
      "There is no tool called hand_over.",
    );
    expect(asks("take_callback", CALLBACK)).toContain(
      "There is no tool called take_callback.",
    );
    jest.advanceTimersByTime(10_000);
    expect(relayed()).toEqual([]);

    bridge.ended();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ outcome: "answered" });
    expect(records[0]?.callback).toBeUndefined();
  });

  test("an outgoing call still ends when asked to", () => {
    const { relayed, asks } = call(true);
    asks("end_call", { summary: "Told them." });
    jest.advanceTimersByTime(10_000);
    expect(relayed()).toEqual(["hangup"]);
  });

  test("an incoming call takes a callback and puts the caller through", () => {
    const { records, relayed, asks } = call(false);
    expect(asks("take_callback", CALLBACK)).toContain("Written down.");
    expect(asks("hand_over", { reason: "wants a person" })).toContain(
      "Putting them through.",
    );
    jest.advanceTimersByTime(10_000);
    expect(relayed()).toEqual(["transfer"]);
    expect(records[0]).toMatchObject({
      outcome: "handed_over",
      callback: { name: "Anna", reason: "The delivery" },
    });
  });
});

describe("medical results on the phone", () => {
  const who = {
    business: "Demo Clinic",
    employee: "Υποδοχή",
    title: "Front Desk",
    blockAmka: false,
  };
  const open = phoneRules({ ...who, afterHours: false });
  const closed = phoneRules({ ...who, afterHours: true });
  const outgoing = outgoingRules({ ...who, purpose: "Υπενθύμιση ραντεβού." });
  const line = (rules: string) =>
    rules.split("\n").find((rule) => rule.startsWith("Medical results")) ?? "";

  test("a caller hears only the prices, hours and terms the instruction gives", () => {
    for (const rules of [open, closed]) {
      expect(rules).toContain(
        "Prices, opening hours, terms and policies: say only what your instructions state",
      );
      expect(rules).toContain("Never add a condition, exception or offer");
    }
    // Closed: nobody to put the caller through to.
    expect(open).toContain("say you do not know and put them through");
    expect(closed).toContain("say you do not know and offer a callback");
  });

  test("every call: never read out, interpreted, released or asked for, and who does it", () => {
    for (const rules of [open, closed, outgoing]) {
      expect(line(rules)).toContain(
        "never read out, interpret or release them",
      );
      expect(line(rules)).toContain("never ask for them");
      expect(line(rules)).toContain("authorised staff");
      expect(line(rules)).toContain("Για τα αποτελέσματά σας");
      expect(line(rules)).toContain(
        "Bookings, prices and preparation instructions are ordinary work",
      );
    }
  });

  test("what comes next is only what that call can do", () => {
    expect(line(open)).toContain("hand_over");
    expect(line(open)).toContain("take_callback");
    // Closed: nobody is put through.
    expect(line(closed)).not.toContain("hand_over");
    expect(line(closed)).toContain("take_callback");
    // A call the business placed has neither tool, so it promises neither.
    expect(line(outgoing)).not.toMatch(/hand_over|take_callback/);
    expect(line(outgoing)).toContain("call the practice");
    expect(line(outgoing)).toContain("even if that is what this call is for");
  });
});
