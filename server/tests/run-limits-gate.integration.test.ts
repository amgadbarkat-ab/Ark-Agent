import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AbstractAgent,
  type BaseEvent,
  EventType,
  type Message,
  type RunAgentInput,
} from "@ag-ui/client";
import { eq } from "drizzle-orm";
import { Observable, type Subscriber } from "rxjs";
import { runLimitsOf } from "../../shared/run-limits";
import { RunGateAgent } from "../src/accounts/run-gate";
import { createRunSlots } from "../src/accounts/run-slots";
import { createAccountStore } from "../src/accounts/store";
import { createHandoffDelivery } from "../src/agents/handoff-delivery";
import {
  createRunDeadlines,
  createRunLimits,
  RunLimitsAgent,
} from "../src/agents/run-limits";
import { createDatabase } from "../src/db/client";
import { tenantMemberships, tenants, users } from "../src/db/schema";
import { createTurnRunner } from "../src/routines/run-turn";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * What a run is told it has left, behind the real gate and for each way a run starts: a message, a
 * routine, and work handed on by a colleague.
 *
 * Two things hold together here and nowhere else. The gate decides exactly as it does without the
 * note: the same refusals, the same waiting. And the note counts what the gate counts, so the place
 * this run took is in it and the time is what is left after any wait.
 */

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const accounts = createAccountStore(database, { billingMode: "subscriptions" });
const slots = createRunSlots(database);
const made: string[] = [];

async function person(plan: "agent" | "team" = "team") {
  const id = `limits-${randomUUID()}`;
  await database.insert(users).values({ id, email: `${id}@example.com` });
  made.push(id);
  const tenantId = await accounts.ensureTenant(id);
  await accounts.applySubscription(tenantId, {
    planId: plan,
    status: "active",
  });
  return { id, tenantId };
}

afterEach(async () => {
  for (const id of made.splice(0)) {
    const rows = await database
      .select({ tenantId: tenantMemberships.tenantId })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.userId, id));
    await database.delete(users).where(eq(users.id, id));
    for (const row of rows)
      await database.delete(tenants).where(eq(tenants.id, row.tenantId));
  }
});
afterAll(async () => {
  await database.$client.close();
});

/** Answers at once, unless it is told to hold; keeps what it was told on every run. */
class Employee extends AbstractAgent {
  notes: (string | undefined)[] = [];
  held?: Subscriber<BaseEvent>[];
  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable((subscriber) => {
      this.notes.push(runLimitsOf(input.forwardedProps));
      const { threadId, runId } = input;
      const say = (event: object) => subscriber.next(event as BaseEvent);
      say({ type: EventType.RUN_STARTED, threadId, runId });
      if (this.held) {
        this.held.push(subscriber);
        return;
      }
      say({
        type: EventType.TEXT_MESSAGE_START,
        messageId: "a1",
        role: "assistant",
      });
      say({
        type: EventType.TEXT_MESSAGE_CONTENT,
        messageId: "a1",
        delta: "Done.",
      });
      say({ type: EventType.TEXT_MESSAGE_END, messageId: "a1" });
      say({ type: EventType.RUN_FINISHED, threadId, runId });
      subscriber.complete();
    });
  }
  clone(): Employee {
    const cloned = super.clone() as Employee;
    cloned.notes = this.notes;
    cloned.held = this.held;
    return cloned;
  }
}

const deadlines = createRunDeadlines();
const read = createRunLimits({
  entitlementFor: (id) => accounts.entitlementFor(id),
  activeBots: (tenantId) => slots.activeBots(tenantId),
  deadlines,
});

/** The employee as `index.ts` builds it: the gate outside, the note inside it. */
function gated(actorId: string, botId: string, bot: Employee) {
  return new RunGateAgent(
    new RunLimitsAgent(bot, (runId) => read({ actorId, botId }, runId)),
    { actorId, botId },
    { accounts, slots, pollMs: 20, heartbeatMs: 40 },
  );
}

const input = (): RunAgentInput =>
  ({
    threadId: `t-${randomUUID()}`,
    runId: `r-${randomUUID()}`,
    messages: [{ id: "m1", role: "user", content: "Hi" }],
    tools: [],
    context: [],
    state: {},
    forwardedProps: {},
  }) as RunAgentInput;

function start(agent: AbstractAgent) {
  const events: BaseEvent[] = [];
  const done: { error?: Error; complete: boolean } = { complete: false };
  const subscription = agent.run(input()).subscribe({
    next: (event) => events.push(event),
    error: (error) => {
      done.error = error;
    },
    complete: () => {
      done.complete = true;
    },
  });
  return { events, done, subscription };
}

const until = async (check: () => boolean | Promise<boolean>, ms = 5_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out waiting");
};

/** The platform's runner, as far as these two paths use it: it runs the agent it is given. */
const runner = {
  run: (request: { agent: AbstractAgent; input: RunAgentInput }) =>
    new Observable<BaseEvent>((subscriber) => {
      request.agent
        .runAgent({
          runId: request.input.runId,
          forwardedProps: request.input.forwardedProps,
        })
        .then(
          () => subscriber.complete(),
          (error) => subscriber.error(error),
        );
    }),
  stop: async () => true,
};

describe("every way a run starts", () => {
  test("a message: the plan's places with this run among them, and no time limit", async () => {
    const ann = await person();
    const bot = new Employee({ agentId: "sales" });
    const run = start(gated(ann.id, "sales", bot).clone());
    await until(() => run.done.complete);
    expect(bot.notes).toHaveLength(1);
    expect(bot.notes[0]).toContain("1 of the 15 digital employees");
    expect(bot.notes[0]).not.toContain("Time:");
  });

  test("a routine: also how long its turn may take", async () => {
    const ann = await person();
    const bot = new Employee({ agentId: "sales" });
    const runTurn = createTurnRunner({
      intelligence: {
        getOrCreateThread: async () => ({}),
        getThreadMessages: async () => ({ messages: [] }),
        ɵacquireThreadLock: async () => ({}),
        ɵrenewThreadLock: async () => ({}),
        ɵcleanupThreadLock: async () => {},
      },
      runner,
      buildAgentFor: async ({ ownerUserId, agentId }) =>
        gated(ownerUserId, agentId, bot),
      deadlines,
    });
    const { replyText } = await runTurn({
      ownerUserId: ann.id,
      routineId: "routine-1",
      agentId: "sales",
      threadId: "thread-1",
      instruction: "Post the summary.",
    });
    expect(replyText).toBe("Done.");
    expect(bot.notes[0]).toContain("about 5 minutes");
    expect(bot.notes[0]).toContain("1 of the 15 digital employees");
  });

  test("work from a colleague: the colleague's own limits, and how long it may take", async () => {
    const ann = await person();
    const lead = new Employee({ agentId: "lead" });
    lead.held = [];
    const asking = start(gated(ann.id, "lead", lead));
    await until(() => lead.notes.length === 1);

    const bot = new Employee({ agentId: "analyst" });
    await createHandoffDelivery({
      agentFor: async ({ actorId, botId }) => gated(actorId, botId, bot),
      history: async () => [] as Message[],
      runner,
      lock: {
        acquire: async ({ runId }) => ({ runId }),
        renew: async () => {},
        release: async () => {},
      },
      mintThreadId: () => "scratch",
      newRunId: () => randomUUID(),
      deadlines,
    }).deliver({
      work: {
        fromBotId: "lead",
        toBotId: "analyst",
        actorId: ann.id,
        threadId: "thread-1",
        runId: "run-1",
        depth: 1,
        task: "find it",
      },
      message: "find it",
      shown: "s",
      assertion: "signed",
    });
    asking.subscription.unsubscribe();
    expect(bot.notes[0]).toContain("about 30 minutes");
    expect(bot.notes[0]).toContain("2 of the 15 digital employees");
  });
});

describe("the gate decides as it did", () => {
  test("a full plan still waits for a place, and is told once it has one", async () => {
    const ann = await person("agent");
    const first = new Employee({ agentId: "first" });
    first.held = [];
    const working = start(gated(ann.id, "first", first));
    await until(() => first.notes.length === 1);
    expect(first.notes[0]).toContain("No place is free");

    const second = new Employee({ agentId: "second" });
    const waiting = start(gated(ann.id, "second", second));
    await until(() =>
      waiting.events.some(
        (event) =>
          event.type === EventType.CUSTOM &&
          (event as { name?: string }).name === "ark.queued",
      ),
    );
    expect(second.notes).toHaveLength(0);

    for (const subscriber of first.held) subscriber.complete();
    await until(() => working.done.complete && waiting.done.complete);
    expect(second.notes).toHaveLength(1);
    // The gate gives a place back just after the run is over, not before.
    await until(async () => (await slots.activeBots(ann.tenantId)) === 0);
  });

  test("an account that may not run is refused in the same words, and nothing is started", async () => {
    const ann = await person();
    await accounts.suspend(ann.tenantId, "unpaid");
    const bot = new Employee({ agentId: "sales" });
    const withNote = start(gated(ann.id, "sales", bot));
    const without = start(
      new RunGateAgent(
        bot,
        { actorId: ann.id, botId: "sales" },
        { accounts, slots },
      ),
    );
    await until(() => Boolean(withNote.done.error && without.done.error));
    expect(withNote.done.error?.message).toBe(
      without.done.error?.message ?? "",
    );
    expect(withNote.events).toEqual(without.events);
    expect(bot.notes).toHaveLength(0);
  });
});
