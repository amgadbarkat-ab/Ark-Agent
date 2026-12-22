import { afterAll, beforeEach, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { createAgentProfileStore } from "../src/agents/profile-store";
import type { AppVariables } from "../src/auth/guards";
import { createDatabase } from "../src/db/client";
import {
  activationState,
  agentProfiles,
  agents,
  trainingRequests,
  trialState,
  users,
} from "../src/db/schema";
import { trainingRoutes } from "../src/training/routes";
import {
  createTrainingService,
  readTrainingAnswer,
} from "../src/training/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * "Train your agents" in the app: nothing leaves the computer before payment, what goes is exactly what
 * was read, and only BlackArk's answer says that it is paid.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const maria = `user-training-${randomUUID()}`;
const nikos = `user-training-${randomUUID()}`;
const desk = `agent-${randomUUID()}`;
const INSTALL = "5c6d7e8f-0000-4000-8000-0000000000d1";
const DAY = 24 * 60 * 60 * 1000;
const TIERS = [
  { key: "one", upTo: 1, monthlyCents: 1500 },
  { key: "five", upTo: 5, monthlyCents: 2500 },
];

/** BlackArk, in memory: what it was asked, what is paid, and what its board received. */
let asked: Array<Record<string, unknown>> = [];
let paid: Array<Record<string, unknown>> = [];
let received: Array<Record<string, unknown>> = [];
let down = false;
let boardDown = false;
let clock = Date.parse("2026-12-22T10:00:00Z");
const events: string[] = [];
const orders = new Map<string, Record<string, unknown>>();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const send = (async (_url: string, init: RequestInit) => {
  if (down) throw new Error("no network");
  const body = JSON.parse(String(init.body));
  asked.push(body);
  if (body.order) orders.set(body.order.request, body.order);
  if (body.cancel)
    for (const order of paid)
      if (
        order.request === body.cancel.request &&
        sha(body.cancel.secret) === orders.get(body.cancel.request)?.cancelHash
      )
        order.status = "ending";
  const wanted = paid.find((order) => order.request === body.upload?.request);
  if (wanted && !boardDown) {
    received.push(body.upload);
    wanted.received = true;
  }
  return Response.json({
    open: true,
    tiers: TIERS,
    buyUrl: body.order
      ? `https://blackark.uk/checkin/buy/?for=${body.order.request}`
      : null,
    orders: paid,
  });
}) as unknown as typeof fetch;

const service = createTrainingService(database, {
  profiles: createAgentProfileStore(database),
  conversations: {
    threads: async () => [],
    messages: async () => [],
    remove: async () => {},
  },
  version: "0.1.78",
  send,
  now: () => clock,
  audit: async (event) => {
    events.push(event.type);
  },
});

let role: "admin" | "user" = "admin";
let who = maria;
let subprofile = false;
const app = new Hono<{ Variables: AppVariables }>();
app.route(
  "/api/training",
  trainingRoutes(
    async (context, next) => {
      context.set("actor", { id: who, role } as AppVariables["actor"]);
      await next();
    },
    service,
    async () => subprofile,
  ),
);
const call = async (method: string, path: string, body?: unknown) => {
  const response = await app.request(`/api/training${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    json: (text ? JSON.parse(text) : null) as never as {
      // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever came back.
      [key: string]: any;
    },
  };
};
const form = {
  agentIds: [desk],
  goal: "Answer faster, or call 6912345678",
  context: "A shop",
  months: 3,
  includeChats: false,
};
const prepare = async () =>
  (await call("POST", "/requests", form)).json.prepared.request.id as string;
const pay = (request: string) =>
  paid.push({
    request,
    agents: 1,
    status: "active",
    orderedAt: "2026-12-22T10:05:00Z",
    paidUntil: "2027-01-22T10:05:00Z",
    sha256: orders.get(request)?.sha256 ?? "",
    received: false,
  });

beforeEach(async () => {
  asked = [];
  paid = [];
  received = [];
  events.length = 0;
  down = false;
  boardDown = false;
  role = "admin";
  who = maria;
  subprofile = false;
  clock += DAY;
  await database
    .insert(users)
    .values(
      [maria, nikos].map((id) => ({
        id,
        email: `${id}@example.test`,
        name: id,
      })),
    )
    .onConflictDoNothing();
  await database
    .insert(agents)
    .values({
      id: desk,
      name: "Front Desk",
      type: "built_in",
      configuration: {},
    })
    .onConflictDoNothing();
  await database
    .insert(agentProfiles)
    .values({
      agentId: desk,
      ownerUserId: maria,
      title: "Reception",
      roleDescription: "Answers customers.",
      avatarSeed: desk,
      visibility: "private",
    })
    .onConflictDoNothing();
  await database
    .delete(trainingRequests)
    .where(inArray(trainingRequests.userId, [maria, nikos]));
  await database.delete(trialState);
  await database.delete(activationState);
  await database.insert(activationState).values({
    kind: "license",
    customerId: "demo-shop",
    installId: INSTALL,
    payload: "payload",
    signature: "signature",
    nonce: randomUUID(),
    planId: "team",
    validUntil: new Date(clock + 365 * DAY),
    issuedAt: new Date(clock),
  });
});
afterAll(async () => {
  await database.delete(activationState);
  await database.delete(users).where(inArray(users.id, [maria, nikos]));
  await database.delete(agents).where(eq(agents.id, desk));
  await database.$client.close();
});

test("making the package sends nothing, and shows what would go", async () => {
  const { status, json } = await call("POST", "/requests", form);
  expect(status).toBe(201);
  expect(asked).toEqual([]);
  expect(json.prepared.package.goal).toBe("Answer faster, or call [phone]");
  expect(json.prepared.request).toMatchObject({
    status: "prepared",
    agents: ["Front Desk"],
    order: null,
  });
});

test("ordering needs the agreement, and gives the payment page for this request", async () => {
  const id = await prepare();
  expect((await call("POST", `/requests/${id}/order`, {})).status).toBe(400);
  const { json } = await call("POST", `/requests/${id}/order`, { agree: true });
  expect(json.order.buyUrl).toBe(`https://blackark.uk/checkin/buy/?for=${id}`);
  expect(events).toEqual(["training.ordered"]);
  // The word that cancels it stays on the server.
  expect(JSON.stringify(json)).not.toContain("ecret");
  // Not paid: BlackArk is asked, and the package stays here.
  const { json: list } = await call("GET", "?fresh=1");
  expect(list.training.requests[0].status).toBe("ordered");
  expect(received).toEqual([]);
  const said = JSON.stringify(asked);
  expect(said).not.toContain("Answer faster");
});

test("once paid, exactly what was read goes, once, and no copy stays here", async () => {
  const id = await prepare();
  const read = await call("GET", `/requests/${id}/text`);
  await call("POST", `/requests/${id}/order`, { agree: true });
  pay(id);
  const { json } = await call("GET", "?fresh=1");
  expect(json.training.requests[0]).toMatchObject({
    status: "sent",
    order: { status: "active", agents: 1 },
  });
  expect(orders.get(id)).toEqual({
    request: id,
    agents: 1,
    sha256: sha(read.text),
    cancelHash: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  expect(received).toEqual([
    {
      request: id,
      package: read.text,
      agreedVersion: "2026-12-22",
      agreedAt: expect.any(String),
    },
  ]);
  await service.sync();
  expect(received.length).toBe(1);
  expect((await call("GET", `/requests/${id}/text`)).status).toBe(404);
  expect(events).toEqual(["training.ordered", "training.sent"]);
});

test("a package BlackArk could not take waits, and goes the next time", async () => {
  const id = await prepare();
  await call("POST", `/requests/${id}/order`, { agree: true });
  pay(id);
  boardDown = true;
  const { json } = await call("GET", "?fresh=1");
  expect(json.training.requests[0].status).toBe("ordered");
  expect(json.training.error).toContain("could not be reached");
  boardDown = false;
  expect(await service.sync()).toBeNull();
  expect(received.length).toBe(1);
});

test("a different package at BlackArk is not taken for this one", async () => {
  const id = await prepare();
  await call("POST", `/requests/${id}/order`, { agree: true });
  pay(id);
  (paid[0] as Record<string, unknown>).sha256 = sha("something else");
  await call("GET", "?fresh=1");
  const [row] = await database
    .select()
    .from(trainingRequests)
    .where(eq(trainingRequests.id, id));
  expect(row?.status).toBe("ordered");
  expect(row?.package).not.toBeNull();
});

test("a second order is refused while one runs; cancelling ends it with the paid month", async () => {
  const first = await prepare();
  await call("POST", `/requests/${first}/order`, { agree: true });
  pay(first);
  await service.sync();
  const second = await prepare();
  expect(
    (await call("POST", `/requests/${second}/order`, { agree: true })).status,
  ).toBe(409);
  expect((await call("POST", `/requests/${first}/cancel`)).status).toBe(200);
  const { json } = await call("GET", "");
  expect(
    json.training.requests.find((r: { id: string }) => r.id === first).order
      .status,
  ).toBe("ending");
});

test("an unpaid request goes after a week, but only when BlackArk says it is unpaid", async () => {
  const left = await prepare();
  const ordered = await prepare();
  await call("POST", `/requests/${ordered}/order`, { agree: true });
  clock += 8 * DAY;
  down = true;
  await service.sync();
  const ids = async () =>
    (
      await database
        .select({ id: trainingRequests.id })
        .from(trainingRequests)
        .where(eq(trainingRequests.userId, maria))
    ).map((row) => row.id);
  expect(await ids()).toEqual([ordered]);
  expect(left).not.toBe(ordered);
  down = false;
  await service.sync();
  expect(await ids()).toEqual([]);
});

test("deleting one that is paid is refused; one that is not goes", async () => {
  const id = await prepare();
  await call("POST", `/requests/${id}/order`, { agree: true });
  pay(id);
  expect((await call("DELETE", `/requests/${id}`)).status).toBe(409);
  paid = [];
  expect((await call("DELETE", `/requests/${id}`)).status).toBe(204);
});

test("only an administrator, and only their own requests", async () => {
  const id = await prepare();
  who = nikos;
  expect((await call("GET", `/requests/${id}/text`)).status).toBe(404);
  expect(
    (await call("POST", `/requests/${id}/order`, { agree: true })).status,
  ).toBe(404);
  who = maria;
  subprofile = true;
  expect((await call("GET", "")).status).toBe(403);
  subprofile = false;
  role = "user";
  expect((await call("POST", "/requests", form)).status).toBe(403);
});

test("an answer that is not BlackArk's shape is not believed", () => {
  const good = { open: true, tiers: TIERS, buyUrl: null, orders: [] };
  expect(readTrainingAnswer(good)).not.toBeNull();
  for (const bad of [
    null,
    { ...good, open: "yes" },
    { ...good, tiers: [{ key: "one", upTo: 21, monthlyCents: 1 }] },
    { ...good, orders: [{ request: "x", agents: 1, status: "paid" }] },
  ])
    expect(readTrainingAnswer(bad)).toBeNull();
});
