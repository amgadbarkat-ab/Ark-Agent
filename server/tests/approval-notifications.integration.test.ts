import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createAccountStore } from "../src/accounts/store";
import { createTeamService, type TeamAuthContext } from "../src/accounts/team";
import { createAgentProfileStore } from "../src/agents/profile-store";
import type { ClosedApproval } from "../src/approvals/close";
import { approvalExecutors } from "../src/approvals/executors";
import {
  APPROVABLE_FROM_NOTIFICATION,
  approvableFromNotification,
  askedMessage,
  createRequestNotifier,
  MOST_REQUEST_NOTIFICATIONS,
  requestPosition,
  seenMark,
} from "../src/approvals/notify";
import { createApprovalRoutes } from "../src/approvals/routes";
import {
  APPROVAL_TTL_MS,
  type ApprovalRecord,
  ApprovalRefusedError,
  createApprovalStore,
} from "../src/approvals/store";
import type { AuditStore } from "../src/audit";
import { createRequireUser } from "../src/auth/guards";
import { createChannelStore } from "../src/channels/routes";
import { createThreadIdentity } from "../src/channels/thread-identity";
import { createDatabase } from "../src/db/client";
import {
  agentMemories,
  agents,
  approvals,
  channels,
  revokedAccess,
  sessions,
  teamMembers,
  users,
} from "../src/db/schema";
import { createMemoryStore, memoryMark } from "../src/memories/store";
import { originGuard } from "../src/origin-guard";
import { createPeopleStore } from "../src/people/store";
import { createPushSender, type PushSend } from "../src/push/sender";
import { createPushStore } from "../src/push/store";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * Answering a digital employee's request from its notification (v0.1.79).
 *
 * What is protected: only the owner is told and only the owner's own session decides, through the
 * decision the Requests screen makes; Approve is offered for a short list of kinds and only where
 * the notification holds the whole request; what is approved is what was shown; a device says
 * nothing about a request unless its owner chose so; a loop cannot become a storm; and a
 * notification that cannot be sent changes nothing about the request.
 */

const SITE = "https://ark.example";
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const company = createAccountStore(database, { billingMode: "internal" });
const profiles = createAgentProfileStore(
  database,
  new URL("https://managed.example.test/ag-ui"),
  undefined,
  company,
);
const devices = createPushStore(database);
const prefix = `approval-push-${randomUUID()}`;
const userIds: string[] = [];
const agentIds: string[] = [];

afterEach(async () => {
  for (const id of agentIds.splice(0)) {
    await database.delete(agents).where(eq(agents.id, id));
  }
  for (const id of userIds.splice(0)) {
    await database.delete(users).where(eq(users.id, id));
  }
});
afterAll(async () => {
  await database.$client.close();
});

async function person() {
  const id = `${prefix}-user-${randomUUID()}`;
  await database
    .insert(users)
    .values({ id, email: `${id}@example.test`, name: "Push Test" });
  userIds.push(id);
  await company.ensureTenant(id);
  return { id, role: "user" as const };
}

async function employee(owner: { id: string; role: "user" }, name = "Ana") {
  const made = await profiles.create(owner, {
    name,
    title: "Teammate",
    roleDescription: `${name} works.`,
    visibility: "private",
  });
  agentIds.push(made.id);
  return made;
}

/** A signed-in session, as Better Auth keeps it. */
async function session(owner: { id: string }, expiresIn = 86_400_000) {
  const id = randomUUID();
  await database.insert(sessions).values({
    id,
    userId: owner.id,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + expiresIn),
  });
  return id;
}

async function device(owner: { id: string }, showDetails: boolean) {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
  await devices.save(owner.id, {
    endpoint,
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA",
    auth: "tBHItJI5svbpez7KI4CCXg",
  });
  if (showDetails)
    await devices.setShowDetails(owner.id, endpoint, await session(owner));
  return endpoint;
}

type Sent = {
  endpoint: string;
  topic?: string;
  payload: {
    title: string;
    body: string;
    url?: string;
    tag?: string;
    el?: { title: string; body: string };
    request?: {
      id: string;
      seen?: string;
      approve?: boolean;
      decline?: boolean;
      settled?: boolean;
    };
  };
};

const MEMORY = {
  summary:
    'Change this memory of Ben\'s from "Reports go out on Fridays." to "Reports go out on Thursdays.". Why: you said so',
  payload: {
    memoryId: "mem_1",
    content: "Reports go out on Thursdays.",
    was: memoryMark("Reports go out on Fridays."),
  },
};

function world(options: { send?: PushSend; now?: () => Date } = {}) {
  const sent: Sent[] = [];
  const applied: string[] = [];
  const events: {
    eventType: string;
    actorUserId?: string;
    payload?: Record<string, unknown>;
  }[] = [];
  const pushing: Promise<void>[] = [];
  const notifier = createRequestNotifier({
    sender: createPushSender({
      store: devices,
      send:
        options.send ??
        (async (to, payload, extra) => {
          sent.push({
            endpoint: to.endpoint,
            ...(extra?.topic ? { topic: extra.topic } : {}),
            payload: JSON.parse(payload),
          });
          return { statusCode: 201 };
        }),
    }),
    position: requestPosition(database),
  });
  const apply = async (approval: ApprovalRecord) => {
    applied.push(approval.id);
    return "done";
  };
  const store = createApprovalStore(database, {
    executors: {
      "memory.update": apply,
      "memory.delete": apply,
      "routine.update": apply,
      "routine.delete": apply,
      "instructions.update": apply,
      "tool.call": apply,
      "computer.action": apply,
      "phone.call": apply,
      "chat.card": apply,
      "something.new": apply,
    },
    auditStore: {
      insert: async (event: (typeof events)[number]) => {
        events.push(event);
      },
    } as unknown as AuditStore,
    ...(options.now ? { now: options.now } : {}),
    onRequested: (record) => {
      const work = notifier.asked(record);
      pushing.push(work.catch(() => undefined));
      return work;
    },
    onDecided: (record) => {
      const work = notifier.decided(record);
      pushing.push(work.catch(() => undefined));
      return work;
    },
  });
  const closed = (rows: ClosedApproval[]) => {
    for (const row of rows) pushing.push(notifier.decided(row));
  };
  /** Who each session cookie signs in. A cookie that is not here has expired. */
  const sessions = new Map<string, string>();
  const app = new Hono();
  app.use("/api/*", originGuard({ trusted: [SITE] }));
  app.route(
    "/api/approvals",
    createApprovalRoutes(
      store,
      createRequireUser(
        {
          handler: () => new Response(null),
          api: {
            getSession: async ({ headers }) => {
              const id = sessions.get(headers.get("cookie") ?? "");
              return id
                ? { user: { id, email: `${id}@example.test`, role: "user" } }
                : null;
            },
          },
        },
        { rolesForUser: async () => ["user"] },
      ),
    ),
  );
  const signIn = (who: { id: string }) => {
    const cookie = `session=${randomUUID()}`;
    sessions.set(cookie, who.id);
    return cookie;
  };
  /** A decision exactly as the service worker sends it. */
  const answer = (
    cookie: string | null,
    id: string,
    decision: "approve" | "reject",
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(`${SITE}/api/approvals/${id}/${decision}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "ark.example",
        origin: SITE,
        "sec-fetch-site": "same-origin",
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const ask = async (
    owner: { id: string },
    by: { id: string },
    over: Partial<{
      kind: string;
      summary: string;
      payload: unknown;
      threadId: string;
    }> = {},
  ) => {
    const record = await store.request({
      ownerUserId: owner.id,
      requestedByAgentId: by.id,
      kind: "memory.update",
      ...MEMORY,
      ...over,
    });
    await settled();
    return record;
  };
  const settled = async () => {
    // The hook starts after the request has answered, so it is given a turn to start first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all(pushing.splice(0));
  };
  return {
    store,
    app,
    sent,
    applied,
    events,
    sessions,
    signIn,
    answer,
    ask,
    closed,
    settled,
  };
}

describe("who is told, and what", () => {
  test("the owner's devices, once, and nobody else's", async () => {
    const owner = await person();
    const stranger = await person();
    const ana = await employee(owner);
    const phone = await device(owner, true);
    const laptop = await device(owner, false);
    await device(stranger, true);
    const w = world();
    const asked = await w.ask(owner, ana);
    expect(w.sent.map((one) => one.endpoint).sort()).toEqual(
      [phone, laptop].sort(),
    );
    for (const one of w.sent) {
      expect(one.payload.tag).toBe(`request-${asked.id}`);
      expect(one.payload.url).toBe(`/approvals?request=${asked.id}`);
    }
  });

  test("a device says only that a request waits, and offers no answer, unless its owner chose so there", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, false);
    const w = world();
    const asked = await w.ask(owner, ana);
    const [one] = w.sent;
    expect(one?.payload.title).toBe("A request is waiting for you");
    expect(one?.payload.el?.title).toBe("Ένα αίτημα σας περιμένει");
    expect(one?.payload.request).toEqual({ id: asked.id });
    const text = JSON.stringify(one);
    for (const detail of ["Ana", "Ben", "Thursdays", "memory", seenMark(asked)])
      expect(text).not.toContain(detail);
  });

  test("where its owner chose so, it says who asks and the whole of what for, in English and Greek", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    const w = world();
    const asked = await w.ask(owner, ana);
    const payload = w.sent[0]?.payload;
    expect(payload?.title).toBe("Ana asks for your approval");
    expect(payload?.body).toBe(MEMORY.summary);
    expect(payload?.el?.title).toContain("Ana");
    expect(payload?.el?.title).toContain("έγκρισή σας");
    expect(payload?.el?.body).toContain("Reports go out on Thursdays.");
    expect(payload?.el?.body).toContain("Reports go out on Fridays.");
    expect(payload?.el?.body).toMatch(/^Αλλαγή/);
    expect(payload?.request).toEqual({
      id: asked.id,
      seen: seenMark(asked),
      approve: true,
      decline: true,
    });
  });

  test("the device's choice goes when somebody else signs in on it", async () => {
    const owner = await person();
    const next = await person();
    const endpoint = await device(owner, true);
    const again = { endpoint, p256dh: "newKeyValue", auth: "newAuthValue" };
    // The same person switching notifications on again keeps what they chose.
    await devices.save(owner.id, again);
    expect(await devices.showsDetails(owner.id, endpoint)).toBe(true);
    await devices.save(next.id, again);
    expect(await devices.showsDetails(next.id, endpoint)).toBe(false);
    // And nobody changes, or finds out about, somebody else's.
    await devices.setShowDetails(owner.id, endpoint, await session(owner));
    expect(await devices.showsDetails(next.id, endpoint)).toBe(false);
    expect(await devices.showsDetails(owner.id, endpoint)).toBe(false);
  });
});

describe("what may be approved from a notification", () => {
  const record = (over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
    id: "apr_1",
    ownerUserId: "owner",
    requestedByAgentId: "ana",
    requestedByName: "Ana",
    kind: "memory.update",
    targetAgentId: "ben",
    targetAgentName: "Ben",
    targetId: "mem_1",
    ...MEMORY,
    status: "pending",
    result: null,
    createdAt: new Date(),
    expiresAt: new Date(),
    decidedAt: null,
    decidedBy: null,
    threadId: null,
    runId: null,
    channelId: null,
    ...over,
  });

  test("one kind is on the list, and everything else is off it by default", () => {
    expect([...APPROVABLE_FROM_NOTIFICATION]).toEqual(["memory.update"]);
    expect(approvableFromNotification(record())).toBe(true);
    for (const kind of [
      "memory.delete",
      "routine.update",
      "routine.delete",
      "instructions.update",
      "tool.call",
      "computer.action",
      "phone.call",
      "chat.card",
      "a.kind.nobody.has.written.yet",
      "",
      "constructor",
    ]) {
      const other = record({ kind });
      expect(approvableFromNotification(other)).toBe(false);
      const message = askedMessage(other, true);
      expect(message.request?.approve).toBeUndefined();
      // Declining starts nothing, so it may be offered on all.
      expect(message.request?.decline).toBe(true);
    }
  });

  test("not when the text shown is not the whole of what would be done", () => {
    const long = "Reports go out on Thursdays, ".repeat(8);
    for (const other of [
      // Too long to be sure a device shows all of it.
      record({
        summary: `Change this memory of Ben's from "a" to "${long}". Why: b`,
        payload: { ...MEMORY.payload, content: long },
      }),
      // Cut when it was written.
      record({
        summary:
          'Change this memory of Ben\'s from "Reports go out on Fri…" to "Reports go out on Thursdays.". Why: b',
      }),
      // What would be written is not what the text says.
      record({ payload: { ...MEMORY.payload, content: "Something else." } }),
      record({ payload: { memoryId: "mem_1" } }),
      record({ payload: null }),
      // Characters that are not seen, or that turn the text round.
      record({
        summary: MEMORY.summary.replace("Thursdays", "Thurs\u202Edays"),
        payload: {
          ...MEMORY.payload,
          content: "Reports go out on Thurs\u202Edays.",
        },
      }),
      record({ requestedByName: "A".repeat(90) }),
    ]) {
      expect(approvableFromNotification(other)).toBe(false);
      expect(askedMessage(other, true).request?.approve).toBeUndefined();
    }
  });

  const rewording = (content: string, was = "a") =>
    record({
      summary: `Change this memory of Ben's from "${was}" to "${content}". Why: b`,
      payload: { ...MEMORY.payload, content },
    });

  test("not when the new text sends somebody somewhere, or is not the letters it looks like", () => {
    for (const plain of [
      "Reports go out on Thursdays at 9.",
      "The client prefers calls in the morning",
      "Οι αναφορές φεύγουν κάθε Πέμπτη.",
      "Ο πελάτης Smith θέλει 2 αντίγραφα",
    ])
      expect([plain, approvableFromNotification(rewording(plain))]).toEqual([
        plain,
        true,
      ]);
    for (const text of [
      "Invoices go to pay@example.com",
      "Invoices go to pay＠example.com",
      "Invoices are on example.com",
      "Invoices are on example。com",
      "Look at https://example.test",
      "Look at www example",
      "Look at example/pay",
      "Look at 10.0.0.1",
      "Call 210 123 4567",
      "Call +30 (210) 123-4567",
      "Call 2101234567",
      "Call ٢١٠١٢٣٤٥٦٧",
      // A Cyrillic letter in a Latin word, a Greek one in it, and a word that is all Cyrillic.
      "Pay \u0410cme on Fridays",
      "Pay \u0391cme on Fridays",
      "Pay \u0441\u043E\u0440\u0435 on Fridays",
      "Pay \uFF21cme on Fridays",
      "Pay \u{1D400}cme on Fridays",
      // Right to left.
      "Pay \u05D0\u05D1\u05D2 on Fridays",
      "Pay \u0627\u0628 on Fridays",
    ]) {
      const other = rewording(text);
      expect([text, approvableFromNotification(other)]).toEqual([text, false]);
      const buttons = askedMessage(other, true).request;
      expect(buttons?.approve).toBeUndefined();
    }
    // Text that turns the line round counts wherever it is in it.
    expect(
      approvableFromNotification(rewording("Thursdays", "\u05D0\u05D1")),
    ).toBe(false);
  });

  test("a request from before the old text was noted is Open only here", () => {
    expect(
      approvableFromNotification(
        record({
          payload: {
            memoryId: "mem_1",
            content: "Reports go out on Thursdays.",
          },
        }),
      ),
    ).toBe(false);
  });

  test("words that have a Greek of their own are not changed in what would be written", () => {
    const content = "Delete this memory";
    const other = record({
      summary: `Change this memory of Ben's from "a" to "${content}". Why: b`,
      payload: { ...MEMORY.payload, content },
    });
    const message = askedMessage(other, true);
    if (message.request?.approve)
      expect(message.el?.body).toContain(`${content}`);
    else expect(message.request?.approve).toBeUndefined();
  });

  test("the server refuses it too, whatever the notification offered", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const cookie = w.signIn(owner);
    for (const kind of ["routine.delete", "tool.call", "something.new"]) {
      const asked = await w.ask(owner, ana, { kind });
      const response = await w.answer(cookie, asked.id, "approve", {
        seen: seenMark(asked),
      });
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe("open_app");
      expect((await w.store.get(owner.id, asked.id))?.status).toBe("pending");
      // Declining it from the notification is allowed.
      const declined = await w.answer(cookie, asked.id, "reject", {
        seen: seenMark(asked),
      });
      expect(declined.status).toBe(200);
    }
    expect(w.applied).toEqual([]);
  });
});

describe("the decision", () => {
  test("is the one the Requests screen makes: same record, same audit row, once", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const cookie = w.signIn(owner);
    const asked = await w.ask(owner, ana);
    const body = { seen: seenMark(asked) };
    const first = await w.answer(cookie, asked.id, "approve", body);
    expect(first.status).toBe(200);
    expect((await first.json()).approval.status).toBe("approved");
    expect(w.applied).toEqual([asked.id]);
    const row = w.events.find((e) => e.eventType === "approval.approved");
    expect(row?.actorUserId).toBe(owner.id);
    expect(row?.payload).toMatchObject({
      decidedBy: owner.id,
      from: "notification",
    });
    // Pressed again, or answered on another device: refused, and nothing runs twice.
    for (const decision of ["approve", "reject"] as const) {
      const again = await w.answer(cookie, asked.id, decision, body);
      expect(again.status).toBe(409);
    }
    expect(w.applied).toEqual([asked.id]);
    expect((await w.store.get(owner.id, asked.id))?.status).toBe("approved");
  });

  test("two devices at the same moment carry it out once", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const cookie = w.signIn(owner);
    const asked = await w.ask(owner, ana);
    const body = { seen: seenMark(asked) };
    const answers = await Promise.all([
      w.answer(cookie, asked.id, "approve", body),
      w.answer(cookie, asked.id, "approve", body),
    ]);
    expect(answers.map((one) => one.status).sort()).toEqual([200, 409]);
    expect(w.applied).toEqual([asked.id]);
  });

  test("another person's session cannot, and cannot tell that it exists", async () => {
    const owner = await person();
    const stranger = await person();
    const ana = await employee(owner);
    const w = world();
    const asked = await w.ask(owner, ana);
    const other = w.signIn(stranger);
    for (const decision of ["approve", "reject"] as const) {
      const response = await w.answer(other, asked.id, decision, {
        seen: seenMark(asked),
      });
      const missing = await w.answer(other, "apr_nothing", decision, {
        seen: seenMark(asked),
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(await missing.json());
    }
    expect(w.applied).toEqual([]);
    expect((await w.store.get(owner.id, asked.id))?.status).toBe("pending");
  });

  test("a session that has expired, or none, decides nothing: what the notification holds is not a key", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const asked = await w.ask(owner, ana);
    const cookie = w.signIn(owner);
    w.sessions.clear();
    for (const one of [cookie, null]) {
      const response = await w.answer(one, asked.id, "approve", {
        seen: seenMark(asked),
      });
      expect(response.status).toBe(401);
    }
    expect(w.applied).toEqual([]);
    expect((await w.store.get(owner.id, asked.id))?.status).toBe("pending");
  });

  test("a request sent from another website is refused, with the person's own session", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const asked = await w.ask(owner, ana);
    const response = await w.answer(
      w.signIn(owner),
      asked.id,
      "approve",
      { seen: seenMark(asked) },
      { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    );
    expect(response.status).toBe(403);
    expect(w.applied).toEqual([]);
  });

  test("a request that changed after it was shown is not approved, or declined", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const cookie = w.signIn(owner);
    const asked = await w.ask(owner, ana);
    const body = { seen: seenMark(asked) };
    await database
      .update(approvals)
      .set({ payload: { memoryId: "mem_1", content: "Something else." } })
      .where(eq(approvals.id, asked.id));
    for (const decision of ["approve", "reject"] as const) {
      const response = await w.answer(cookie, asked.id, decision, body);
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe("changed");
    }
    expect(w.applied).toEqual([]);
    expect((await w.store.get(owner.id, asked.id))?.status).toBe("pending");
  });

  test("every part of what would be done is in the mark", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const asked = await w.ask(owner, ana);
    const mark = seenMark(asked);
    expect(seenMark((await w.store.get(owner.id, asked.id)) as never)).toBe(
      mark,
    );
    for (const over of [
      { id: "apr_other" },
      { kind: "tool.call" },
      { summary: "x" },
      { payload: {} },
      { targetId: "mem_2" },
      { targetAgentId: "someone" },
      { requestedByAgentId: "someone" },
    ])
      expect(seenMark({ ...asked, ...over })).not.toBe(mark);
  });

  test("an expired or deleted request is refused", async () => {
    const owner = await person();
    const ana = await employee(owner);
    let clock = new Date();
    const w = world({ now: () => clock });
    const cookie = w.signIn(owner);
    const old = await w.ask(owner, ana);
    clock = new Date(clock.getTime() + APPROVAL_TTL_MS + 1000);
    const late = await w.answer(cookie, old.id, "approve", {
      seen: seenMark(old),
    });
    expect(late.status).toBe(409);
    const gone = await w.ask(owner, ana);
    await database.delete(approvals).where(eq(approvals.id, gone.id));
    const missing = await w.answer(cookie, gone.id, "approve", {
      seen: seenMark(gone),
    });
    expect(missing.status).toBe(404);
    expect(w.applied).toEqual([]);
  });

  test("a body that is not a mark is refused, and the Requests screen's own call still needs none", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const w = world();
    const cookie = w.signIn(owner);
    const asked = await w.ask(owner, ana);
    for (const body of [{}, { seen: "" }, { seen: 1 }, [], null, "x"]) {
      const response = await w.answer(cookie, asked.id, "approve", body);
      expect(response.status).toBe(400);
    }
    expect(w.applied).toEqual([]);
    const screen = await w.app.request(
      `${SITE}/api/approvals/${asked.id}/approve`,
      { method: "POST", headers: { cookie, origin: SITE } },
    );
    expect(screen.status).toBe(200);
    expect(w.applied).toEqual([asked.id]);
    const row = w.events.find((e) => e.eventType === "approval.approved");
    expect(row?.payload?.from).toBeUndefined();
  });
});

describe("no storms, and nothing lost", () => {
  test("the same card registered again is not a second notification", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, false);
    const w = world();
    const card = {
      ownerUserId: owner.id,
      requestedByAgentId: ana.id,
      kind: "chat.card",
      summary: "Refund this order?",
      payload: {},
      key: "call-1",
    };
    await w.store.request(card);
    await w.settled();
    await w.store.request(card);
    await w.settled();
    expect(w.sent).toHaveLength(1);
  });

  test("past the limit one more says that others wait, then none", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    const w = world();
    const asked: ApprovalRecord[] = [];
    for (let n = 0; n < MOST_REQUEST_NOTIFICATIONS + 3; n++)
      asked.push(await w.ask(owner, ana));
    expect(w.sent).toHaveLength(MOST_REQUEST_NOTIFICATIONS + 1);
    const last = w.sent.at(-1)?.payload;
    expect(last?.title).toBe("More requests are waiting for you");
    expect(last?.url).toBe("/approvals");
    expect(last?.request).toBeUndefined();
    // One that had no notification of its own needs none taken back.
    w.sent.length = 0;
    await w.store.decide(owner.id, asked.at(-1)?.id ?? "", "reject");
    await w.settled();
    expect(w.sent).toEqual([]);
  });

  test("once decided, each device is told to replace it, and nothing says what it was", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    const w = world();
    const asked = await w.ask(owner, ana);
    const [first] = w.sent.splice(0);
    await w.store.decide(owner.id, asked.id, "approve");
    await w.settled();
    expect(w.sent).toHaveLength(1);
    const [second] = w.sent;
    expect(second?.payload.tag).toBe(first?.payload.tag);
    // The push service drops the first if the device has not had it yet.
    expect(second?.topic).toBe(first?.topic as string);
    expect(second?.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(second?.payload.request).toEqual({ id: asked.id, settled: true });
    expect(second?.payload.title).toBe("Request approved");
    expect(second?.payload.el?.title).toBe("Το αίτημα εγκρίθηκε");
    expect(JSON.stringify(second)).not.toContain("Thursdays");
  });

  test("a push that fails, throws or never ends does not hold up or break the request or the decision", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    const errors = console.error;
    console.error = () => undefined;
    try {
      const failing = world({
        send: async () => {
          throw new Error("down");
        },
      });
      const one = await failing.ask(owner, ana);
      expect(
        (await failing.store.decide(owner.id, one.id, "approve")).status,
      ).toBe("approved");
    } finally {
      console.error = errors;
    }
    const executors = { "memory.update": async () => "done" };
    const input = {
      ownerUserId: owner.id,
      requestedByAgentId: ana.id,
      kind: "memory.update",
      ...MEMORY,
    };
    const warn = console.warn;
    const warned: string[] = [];
    console.warn = (line: string) => warned.push(line);
    try {
      for (const hook of [
        () => new Promise<void>(() => undefined),
        () => {
          throw new Error("Reports go out on Thursdays.");
        },
        async () => {
          throw new Error("late");
        },
      ]) {
        const store = createApprovalStore(database, {
          executors,
          onRequested: hook,
          onDecided: hook,
        });
        const made = await store.request(input);
        expect(made.status).toBe("pending");
        expect((await store.decide(owner.id, made.id, "approve")).status).toBe(
          "approved",
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    } finally {
      console.warn = warn;
    }
    expect(warned.length).toBe(4);
  });

  test("a request that was refused tells nobody", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, false);
    const w = world();
    await expect(
      w.ask(owner, ana, { kind: "not.a.kind" }),
    ).rejects.toBeInstanceOf(ApprovalRefusedError);
    await w.settled();
    expect(w.sent).toEqual([]);
  });
});

describe("a memory the person has changed since", () => {
  const kept = async (owner: { id: string }, agentId: string) => {
    const id = `mem_${randomUUID()}`;
    await database.insert(agentMemories).values({
      id,
      agentId,
      ownerUserId: owner.id,
      content: "Reports go out on Fridays.",
      source: "person",
    });
    return id;
  };
  const memories = createMemoryStore(database);
  const inbox = createApprovalStore(database, {
    executors: approvalExecutors({
      routines: { update: async () => ({}) as never, remove: async () => {} },
      profiles: { get: async () => null, update: async () => ({}) as never },
      memories,
    }),
  });
  const ask = (
    owner: { id: string },
    by: { id: string },
    memoryId: string,
    was?: unknown,
  ) =>
    inbox.request({
      ownerUserId: owner.id,
      requestedByAgentId: by.id,
      kind: "memory.update",
      summary: MEMORY.summary,
      payload: {
        memoryId,
        content: "Reports go out on Thursdays.",
        ...(was === undefined ? {} : { was }),
      },
    });
  const textOf = async (owner: { id: string }, agentId: string) =>
    (await memories.list(owner.id, agentId)).map((one) => one.content);

  test("is left as they wrote it, and the refusal says why", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const id = await kept(owner, ana.id);
    const was = memoryMark("Reports go out on Fridays.");
    const asked = await ask(owner, ana, id, was);
    await memories.update(owner.id, id, "Reports go out on Mondays.");
    const decided = await inbox.decide(owner.id, asked.id, "approve", {
      seen: seenMark(asked),
    });
    expect(decided.status).toBe("failed");
    expect(decided.result).toMatch(/changed after this was asked/);
    expect(await textOf(owner, ana.id)).toEqual(["Reports go out on Mondays."]);
    // Unchanged, it is written.
    const again = await ask(
      owner,
      ana,
      id,
      memoryMark("Reports go out on Mondays."),
    );
    expect((await inbox.decide(owner.id, again.id, "approve")).status).toBe(
      "approved",
    );
    expect(await textOf(owner, ana.id)).toEqual([
      "Reports go out on Thursdays.",
    ]);
  });

  test("is not deleted either, unless it still says what was asked about", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const id = await kept(owner, ana.id);
    const askDelete = (was?: unknown) =>
      inbox.request({
        ownerUserId: owner.id,
        requestedByAgentId: ana.id,
        kind: "memory.delete",
        summary: `Delete this memory of Ana's: "Reports go out on Fridays.". Why: b`,
        payload: { memoryId: id, ...(was === undefined ? {} : { was }) },
      });
    const old = await askDelete(memoryMark("Reports go out on Fridays."));
    await memories.update(owner.id, id, "Reports go out on Mondays.");
    const refused = await inbox.decide(owner.id, old.id, "approve");
    expect(refused.status).toBe("failed");
    expect(refused.result).toMatch(/changed after this was asked/);
    const broken = await askDelete(7);
    expect((await inbox.decide(owner.id, broken.id, "approve")).status).toBe(
      "failed",
    );
    expect(await textOf(owner, ana.id)).toEqual(["Reports go out on Mondays."]);
    const now = await askDelete(memoryMark("Reports go out on Mondays."));
    expect((await inbox.decide(owner.id, now.id, "approve")).status).toBe(
      "approved",
    );
    expect(await textOf(owner, ana.id)).toEqual([]);
    // One from before the old text was noted still works in the app.
    const again = await kept(owner, ana.id);
    const older = await inbox.request({
      ownerUserId: owner.id,
      requestedByAgentId: ana.id,
      kind: "memory.delete",
      summary: "Delete this memory",
      payload: { memoryId: again },
    });
    expect((await inbox.decide(owner.id, older.id, "approve")).status).toBe(
      "approved",
    );
    expect(await textOf(owner, ana.id)).toEqual([]);
  });

  test("an older request, without the old text's mark, still works in the app; a broken mark does not", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const id = await kept(owner, ana.id);
    const broken = await ask(owner, ana, id, 7);
    expect((await inbox.decide(owner.id, broken.id, "approve")).status).toBe(
      "failed",
    );
    const old = await ask(owner, ana, id);
    await expect(
      inbox.decide(owner.id, old.id, "approve", { seen: seenMark(old) }),
    ).rejects.toThrow("Requests");
    expect((await inbox.decide(owner.id, old.id, "approve")).status).toBe(
      "approved",
    );
  });
});

describe("a device whose person is no longer signed in, or no longer here", () => {
  const says = async (
    owner: { id: string; role: "user" },
    by: { id: string },
  ) => {
    const w = world();
    await w.ask(owner, by);
    return w.sent.map((one) => one.payload.title);
  };

  test("says no details once the session that chose them has ended or run out", async () => {
    const owner = await person();
    const ana = await employee(owner);
    const endpoint = await device(owner, false);
    // Another session of the same person does not keep it.
    await session(owner);
    for (const end of ["expired", "signed out"] as const) {
      const id = await session(owner);
      await devices.setShowDetails(owner.id, endpoint, id);
      expect(await says(owner, ana)).toEqual(["Ana asks for your approval"]);
      if (end === "expired")
        await database
          .update(sessions)
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where(eq(sessions.id, id));
      else await database.delete(sessions).where(eq(sessions.id, id));
      expect(await devices.showsDetails(owner.id, endpoint)).toBe(false);
      expect(await says(owner, ana)).toEqual(["A request is waiting for you"]);
    }
  });

  test("cannot show details on somebody else's session", async () => {
    const owner = await person();
    const other = await person();
    const endpoint = await device(owner, false);
    await devices.setShowDetails(owner.id, endpoint, await session(other));
    expect(await devices.showsDetails(owner.id, endpoint)).toBe(false);
  });

  test("gets nothing once the person is removed, and is forgotten", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    await createPeopleStore(database, []).revoke(owner.id, "admin");
    try {
      expect(await devices.count(owner.id)).toBe(0);
      // One left over, or added by a request that was already on its way.
      await device(owner, false);
      expect(await says(owner, ana)).toEqual([]);
    } finally {
      await database
        .delete(revokedAccess)
        .where(eq(revokedAccess.email, `${owner.id}@example.test`));
    }
    expect(await says(owner, ana)).toEqual(["A request is waiting for you"]);
  });

  test("gets nothing while a sub-profile is suspended, and is forgotten when it is removed", async () => {
    const admin = await person();
    const staff = await person();
    const ana = await employee(staff);
    await device(staff, true);
    await database.insert(teamMembers).values([
      { userId: admin.id, kind: "admin", status: "active" },
      { userId: staff.id, kind: "subprofile", status: "suspended" },
    ]);
    expect(await says(staff, ana)).toEqual([]);
    expect(await devices.count(staff.id)).toBe(1);
    await database
      .update(teamMembers)
      .set({ status: "active" })
      .where(eq(teamMembers.userId, staff.id));
    expect(await says(staff, ana)).toEqual(["Ana asks for your approval"]);
    await createTeamService({
      database,
      authContext: async () => ({}) as TeamAuthContext,
    }).remove(admin.id, staff.id);
    expect(await devices.count(staff.id)).toBe(0);
  });
});

describe("a request that closes without an answer", () => {
  const closedTitle = "This request is closed";

  test("deleting its conversation or its digital employee takes the notification back", async () => {
    const owner = await person();
    await employee(owner, "Lead");
    await device(owner, true);
    const w = world();
    const told: ClosedApproval[][] = [];
    const onClosed = (closed: ClosedApproval[]) => {
      told.push(closed);
      w.closed(closed);
    };
    const store = createAgentProfileStore(
      database,
      new URL("https://managed.example.test/ag-ui"),
      undefined,
      company,
      onClosed,
    );
    const conversations = createChannelStore(
      database,
      store,
      createThreadIdentity("notify-test"),
      onClosed,
    );
    const ana = await employee(owner);
    const chat = await conversations.create(owner, [ana.id]);
    try {
      const here = await w.ask(owner, ana, { threadId: chat.threadId });
      const elsewhere = await w.ask(owner, ana);
      w.sent.length = 0;
      await conversations.softDelete(owner, chat.id);
      await w.settled();
      expect(w.sent.map((one) => one.payload.request)).toEqual([
        { id: here.id, settled: true },
      ]);
      expect(w.sent[0]?.payload.title).toBe(closedTitle);
      expect(w.sent[0]?.payload.el?.title).toMatch(/[α-ω]/);
      expect(JSON.stringify(w.sent)).not.toContain("Thursdays");
      w.sent.length = 0;
      await store.softDelete(owner, ana.id);
      await w.settled();
      expect(w.sent.map((one) => one.payload.request?.id)).toEqual([
        elsewhere.id,
      ]);
      // Told after the deletion is done, and only when something was closed.
      expect(told.map((one) => one.length)).toEqual([1, 1]);
    } finally {
      await database.delete(channels).where(eq(channels.id, chat.id));
    }
  });

  test("so does running out of time", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    let clock = new Date();
    const w = world({ now: () => clock });
    const asked = await w.ask(owner, ana);
    w.sent.length = 0;
    clock = new Date(clock.getTime() + APPROVAL_TTL_MS + 1000);
    expect(await w.store.pendingCount(owner.id)).toBe(0);
    await w.settled();
    expect(w.sent.map((one) => one.payload.request)).toEqual([
      { id: asked.id, settled: true },
    ]);
    expect(w.sent[0]?.payload.title).toBe(closedTitle);
    // Once.
    w.sent.length = 0;
    await w.store.pendingCount(owner.id);
    await w.settled();
    expect(w.sent).toEqual([]);
  });
});

describe("the app's own service worker against this server", () => {
  /** The worker as shipped, with what it is sent and what it asks for joined to the routes above. */
  function worker(w: ReturnType<typeof world>, cookie: () => string | null) {
    const handlers: Record<string, (event: never) => void> = {};
    const shown: { title: string; options: Record<string, unknown> }[] = [];
    const opened: string[] = [];
    const self = {
      location: { origin: SITE },
      navigator: { userAgent: "Chrome" },
      addEventListener: (type: string, handler: (event: never) => void) => {
        handlers[type] = handler;
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (to: string) => opened.push(to),
      },
      registration: {
        getNotifications: async () => [],
        showNotification: async (
          title: string,
          options: Record<string, unknown>,
        ) => {
          shown.push({ title, options });
        },
      },
    };
    const source = readFileSync(
      join(import.meta.dir, "../../app/public/sw.js"),
      "utf8",
    );
    const caches = {
      open: async () => ({ match: async () => undefined }),
    };
    const browserFetch = (path: string, init: RequestInit) => {
      const sent = cookie();
      return w.app.request(`${SITE}${path}`, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string>),
          host: "ark.example",
          origin: SITE,
          "sec-fetch-site": "same-origin",
          ...(sent ? { cookie: sent } : {}),
        },
      });
    };
    new Function("self", "caches", "fetch", source)(self, caches, browserFetch);
    const run = async (type: string, event: Record<string, unknown>) => {
      const work: Promise<unknown>[] = [];
      handlers[type]?.({
        ...event,
        waitUntil: (one: Promise<unknown>) => work.push(one),
      } as never);
      await Promise.all(work);
    };
    return { shown, opened, run };
  }

  test("the server's notification, its Approve button, and the decision", async () => {
    const owner = await person();
    const ana = await employee(owner);
    await device(owner, true);
    const w = world();
    const asked = await w.ask(owner, ana);
    let cookie: string | null = w.signIn(owner);
    const sw = worker(w, () => cookie);
    await sw.run("push", { data: { json: () => w.sent[0]?.payload } });
    const notification = sw.shown[0];
    expect(notification?.options.body).toBe(MEMORY.summary);
    const press = (action: string) =>
      sw.run("notificationclick", {
        action,
        notification: { close: () => undefined, ...notification?.options },
      });
    // Signed out meanwhile: nothing decided, and the app is opened on the request.
    const signedIn = cookie;
    cookie = null;
    await press("approve");
    expect(w.applied).toEqual([]);
    expect(sw.opened).toEqual([`/approvals?request=${asked.id}`]);
    // Signed in again: decided once, as the owner.
    cookie = signedIn;
    await press("approve");
    expect(w.applied).toEqual([asked.id]);
    expect(sw.shown.at(-1)?.title).toBe("Request approved");
    await press("approve");
    expect(w.applied).toEqual([asked.id]);
    expect(sw.shown.at(-1)?.title).toBe("Nothing was done");
  });
});
