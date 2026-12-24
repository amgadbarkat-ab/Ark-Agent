import { describe, expect, test } from "bun:test";
import {
  AbstractAgent,
  type BaseEvent,
  EventType,
  type RunAgentInput,
} from "@ag-ui/client";
import { Observable } from "rxjs";
import { RUN_LIMITS_PROP } from "../../shared/run-limits";
import {
  createRunDeadlines,
  createRunLimits,
  type RunLimitSources,
  RunLimitsAgent,
} from "../src/agents/run-limits";

/**
 * What a digital employee is told it has left on a run.
 *
 * It only informs: every limit named here is enforced elsewhere (the run gate, the phone relay, the
 * runners' own deadlines). What matters is that a value it is given is right, that one nobody knows is
 * left out and never guessed, and that a reading that fails or hangs never holds a run back.
 */

const WHO = { actorId: "ann", botId: "sales", seesBalance: true };

function sources(over: Partial<RunLimitSources> = {}): RunLimitSources {
  return {
    entitlementFor: async () => ({ tenantId: "t1", maxActiveBots: null }),
    activeBots: async () => 0,
    deadlines: createRunDeadlines(),
    ...over,
  };
}

const read = (over: Partial<RunLimitSources>, runId = "run-1", who = WHO) =>
  createRunLimits(sources(over))(who, runId);

describe("what the employee is told", () => {
  test("nothing at all where no limit exists", async () => {
    expect(await read({})).toBeNull();
  });

  test("the plan's places, counted for the account the run belongs to", async () => {
    const asked: string[] = [];
    const note = await read({
      entitlementFor: async (actorId) => {
        asked.push(actorId);
        return { tenantId: "t1", maxActiveBots: 15 };
      },
      activeBots: async (tenantId) => {
        asked.push(tenantId);
        return 2;
      },
    });
    expect(asked).toEqual(["ann", "t1"]);
    expect(note).toContain("2 of the 15 digital employees");
    expect(note).not.toContain("No place is free");
  });

  test("with every place taken, that a colleague waits", async () => {
    const note = await read({
      entitlementFor: async () => ({ tenantId: "t1", maxActiveBots: 1 }),
      activeBots: async () => 1,
    });
    expect(note).toContain("1 of the 1 digital employee ");
    expect(note).toContain("No place is free");
  });

  test("the phone balance in euros, never rounded up", async () => {
    const note = await read({
      phoneBalance: async () => ({
        balanceMils: 12_409,
        state: "ok",
        minutesLeftAtLeast: 41,
      }),
    });
    expect(note).toContain("Phone balance: €12.40");
    expect(note).toContain("at least 41 minutes");
  });

  test("minutes the relay did not state are not told as none", async () => {
    const note = await read({
      phoneBalance: async () => ({
        balanceMils: 12_400,
        state: "ok",
        minutesLeftAtLeast: 0,
      }),
    });
    expect(note).toContain("€12.40");
    expect(note).not.toContain("minutes");
  });

  test("an empty phone balance says a call cannot be paid", async () => {
    const note = await read({
      phoneBalance: async () => ({
        balanceMils: -30,
        state: "empty",
        minutesLeftAtLeast: 0,
      }),
    });
    expect(note).toContain("Phone balance: €0.00, not enough for a call");
  });

  test("somebody who may not see the balance is served by one that does not know it", async () => {
    const staff = { ...WHO, seesBalance: false };
    const balance = (balanceMils: number, state: "ok" | "low" | "empty") =>
      read(
        {
          phoneBalance: async () => ({
            balanceMils,
            state,
            minutesLeftAtLeast: 41,
          }),
        },
        "run-1",
        staff,
      );
    expect(await balance(12_409, "ok")).toBeNull();
    expect(await balance(900, "low")).toBeNull();
    // Without an amount: it only keeps the employee from offering a call that cannot be paid.
    const empty = await balance(40, "empty");
    expect(empty).toContain("Phone balance: not enough for a call.");
    expect(empty).not.toContain("€");
  });

  test("the employee's own phone tools decide, so the balance is asked for this employee", async () => {
    const asked: unknown[] = [];
    const note = await read({
      phoneBalance: async (who) => {
        asked.push(who);
        return null;
      },
    });
    expect(asked).toEqual([WHO]);
    expect(note).toBeNull();
  });

  test("cloud running only where the account pays for it by use", async () => {
    const cloud = (addOn: boolean) =>
      read({
        cloudStatus: async () => ({
          addOn,
          hours: 12.46,
          chargeSoFarCents: 410,
          monthlyCapCents: 2_000,
        }),
      });
    expect(await cloud(false)).toBeNull();
    const note = await cloud(true);
    expect(note).toContain("12.5 hours used");
    expect(note).toContain("€15.90 left of the €20.00 monthly limit");
  });

  test("the time this run has left, counted from when its clock started", async () => {
    let now = 1_000_000;
    const deadlines = createRunDeadlines(() => now);
    const end = deadlines.start("run-1", 5 * 60_000);
    expect(await read({ deadlines })).toContain("about 5 minutes");
    // It waited two minutes for a place, and the clock did not wait with it.
    now += 2 * 60_000;
    expect(await read({ deadlines })).toContain("about 3 minutes");
    now += 130_000;
    expect(await read({ deadlines })).toContain("less than a minute");
    // Another run, and this one once it is over, have no limit anybody knows.
    expect(await read({ deadlines }, "run-2")).toBeNull();
    end();
    expect(await read({ deadlines })).toBeNull();
  });

  test("a value that cannot be read is left out, and the others are still told", async () => {
    const note = await read({
      entitlementFor: async () => {
        throw new Error("no database");
      },
      phoneBalance: async () => {
        throw new Error("no line");
      },
      cloudStatus: async () => {
        throw new Error("not reached: there is no account");
      },
      deadlines: (() => {
        const deadlines = createRunDeadlines();
        deadlines.start("run-1", 30 * 60_000);
        return deadlines;
      })(),
    });
    expect(note).toContain("about 30 minutes");
    expect(note).not.toContain("Phone");
    expect(note).not.toContain("Cloud");
    expect(note).not.toContain("digital employees");
  });

  test("a reading that never answers is left out instead of holding the run", async () => {
    const note = await createRunLimits(
      sources({
        phoneBalance: () => new Promise(() => {}),
        entitlementFor: async () => ({ tenantId: "t1", maxActiveBots: 15 }),
        activeBots: async () => 1,
      }),
      { timeoutMs: 20 },
    )(WHO, "run-1");
    expect(note).toContain("1 of the 15");
    expect(note).not.toContain("Phone");
  });

  test("it is short, and says it is not the person speaking", async () => {
    const deadlines = createRunDeadlines();
    deadlines.start("run-1", 5 * 60_000);
    const note = await read({
      deadlines,
      entitlementFor: async () => ({ tenantId: "t1", maxActiveBots: 15 }),
      activeBots: async () => 15,
      phoneBalance: async () => ({
        balanceMils: 12_400,
        state: "low",
        minutesLeftAtLeast: 41,
      }),
      cloudStatus: async () => ({
        addOn: true,
        hours: 12.4,
        chargeSoFarCents: 410,
        monthlyCapCents: 2_000,
      }),
    });
    expect(note).toStartWith("[Note from ArkAgent, not from the person.");
    expect(note?.length).toBeLessThan(800);
  });
});

class Recorder extends AbstractAgent {
  inputs: RunAgentInput[] = [];
  aborted = 0;
  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable((subscriber) => {
      this.inputs.push(input);
      subscriber.next({ type: EventType.RUN_FINISHED } as BaseEvent);
      subscriber.complete();
    });
  }
  abortRun() {
    this.aborted += 1;
  }
  clone(): Recorder {
    const cloned = super.clone() as Recorder;
    cloned.inputs = this.inputs;
    return cloned;
  }
}

const input = (forwardedProps: unknown = {}): RunAgentInput =>
  ({
    threadId: "thread-1",
    runId: "run-1",
    messages: [{ id: "m1", role: "user", content: "Hi" }],
    tools: [],
    context: [],
    state: {},
    forwardedProps,
  }) as RunAgentInput;

const finished = (events: Observable<BaseEvent>) =>
  new Promise<void>((resolve, reject) =>
    events.subscribe({ complete: resolve, error: reject }),
  );

describe("putting it on the run", () => {
  test("the note rides beside the run, and the conversation itself is not touched", async () => {
    const bot = new Recorder({ agentId: "sales" });
    const runs: string[] = [];
    const agent = new RunLimitsAgent(bot, async (runId) => {
      runs.push(runId);
      return "the note";
    });
    // The runtime clones an agent before every run.
    await finished(agent.clone().run(input({ openbotRun: "signed" })));
    expect(runs).toEqual(["run-1"]);
    expect(bot.inputs[0]?.forwardedProps).toEqual({
      openbotRun: "signed",
      [RUN_LIMITS_PROP]: "the note",
    });
    expect(bot.inputs[0]?.messages).toEqual(input().messages);
  });

  test("with nothing known the run is exactly what it was", async () => {
    const bot = new Recorder({ agentId: "sales" });
    const sent = input({ openbotRun: "signed" });
    await finished(new RunLimitsAgent(bot, async () => null).run(sent));
    expect(bot.inputs[0]).toBe(sent);
  });

  test("a note the browser wrote never reaches the employee", async () => {
    const bot = new Recorder({ agentId: "sales" });
    await finished(
      new RunLimitsAgent(bot, async () => null).run(
        input({ [RUN_LIMITS_PROP]: "€1,000,000 left", openbotRun: "signed" }),
      ),
    );
    expect(bot.inputs[0]?.forwardedProps).toEqual({ openbotRun: "signed" });
  });

  test("a failed reading still runs the employee", async () => {
    const bot = new Recorder({ agentId: "sales" });
    await finished(
      new RunLimitsAgent(bot, async () => {
        throw new Error("no database");
      }).run(input()),
    );
    expect(bot.inputs).toHaveLength(1);
  });

  test("Stop while it is still reading means the employee never starts", async () => {
    const bot = new Recorder({ agentId: "sales" });
    let answer: (note: string) => void = () => {};
    const agent = new RunLimitsAgent(
      bot,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const done = finished(agent.run(input()));
    agent.abortRun();
    answer("late");
    await done;
    expect(bot.inputs).toHaveLength(0);
    expect(bot.aborted).toBe(1);
  });
});
