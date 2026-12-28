import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import { Hono } from "hono";
import {
  encodeBase64Url,
  PROFILE_FORMAT,
  readProfile,
} from "../../shared/trial";
import { signText } from "../../shared/trial-sign";
import { createDatabase } from "../src/db/client";
import {
  activationState,
  supportInstall,
  supportRequests,
  supportSeen,
  trialRoster,
  trialState,
} from "../src/db/schema";
import { supportRoutes } from "../src/support/routes";
import { recentLogs } from "../src/support/scrub";
import { createSupportService } from "../src/support/service";
import { createTrialService } from "../src/trial/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const blackArk = generateKeyPairSync("ed25519");
const NOW = new Date("2026-11-18T10:00:00Z");

async function clear() {
  await database.delete(supportRequests);
  await database.delete(supportSeen);
  await database.delete(trialState);
  await database.delete(trialRoster);
  await database.delete(activationState);
  await database.delete(supportInstall);
}
beforeEach(clear);
afterAll(async () => {
  await clear();
  await database.$client.close();
});

async function importTrial() {
  const profile = readProfile({
    v: 1,
    customer: { id: "demo-shop", name: "Demo Shop" },
    issuedAt: "2026-11-15T10:00:00Z",
    startsAt: "2026-11-16T00:00:00Z",
    endsAt: "2026-12-16T00:00:00Z",
    plan: "team",
    createBlocked: true,
    roster: [
      {
        key: "front-desk",
        name: "Front Desk",
        title: "Front Desk",
        roleDescription: "Answers enquiries.",
        instructions: "Draft every reply for approval.",
      },
    ],
  });
  const encoded = encodeBase64Url(JSON.stringify(profile));
  await createTrialService(database, {
    keys: [blackArk.publicKey],
    version: "0.1.49",
    now: () => NOW,
  }).importProfile(
    JSON.stringify({
      format: PROFILE_FORMAT,
      profile: encoded,
      signature: signText(blackArk.privateKey, encoded),
    }),
  );
  const [row] = await database.select().from(trialState);
  return row as typeof trialState.$inferSelect;
}

type Reply = { status: number; body?: unknown } | "unreachable";

function harness(
  replies: Reply[],
  options: { beforeActivation?: boolean } = {},
) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const logs = recentLogs();
  logs.record(
    "error",
    ["mailbox sign-in refused for maria@shop.example"],
    NOW.getTime() - 60_000,
  );
  const service = createSupportService(database, {
    version: "0.1.49",
    secret: "a secret of this server, for tests",
    logs,
    url: "https://blackark.example/checkin/support/",
    now: () => NOW,
    system: () => "Windows 10.0.22631 (x64)",
    ...options,
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      const reply = replies.shift() ?? { status: 200, body: { case: 1 } };
      if (reply === "unreachable") throw new TypeError("fetch failed");
      return Response.json(reply.body ?? {}, { status: reply.status });
    }) as unknown as typeof fetch,
  });
  return { service, sent };
}

const input = {
  subject: "Το Gmail δεν ανοίγει",
  message: "Μετά την ενημέρωση ζητάει ξανά σύνδεση.",
  urgent: true,
  includeDiagnostics: false,
  language: "el" as const,
};

describe("Help & support (#149)", () => {
  test("without a BlackArk trial or licence on this computer, there is nothing to send with", async () => {
    const { service } = harness([]);
    expect(await service.available()).toBe(false);
    await expect(service.preview("user-1", input)).rejects.toThrow("activated");
  });

  test("before activation, on a desktop install: sent unverified, with no proof, and an address only if given", async () => {
    const { service, sent } = harness([{ status: 200, body: { case: 12 } }], {
      beforeActivation: true,
    });
    expect(await service.available()).toBe(true);
    expect(await service.verified()).toBe(false);
    const preview = await service.preview("user-1", {
      ...input,
      contactEmail: " maria@shop.example ",
    });
    expect(preview).toMatchObject({
      customerId: "unverified",
      proof: null,
      contactEmail: "maria@shop.example",
      diagnostics: null,
    });
    expect(preview.installId).toMatch(/^[0-9a-f-]{36}$/);
    const made = await service.submit(
      "user-1",
      { ...input, contactEmail: "maria@shop.example" },
      preview.requestId,
    );
    expect(made).toMatchObject({ status: "sent", caseNumber: 12 });
    expect(sent[0]?.body).toEqual(preview);
    // The same random id every time, and no address when none is given.
    const again = await service.preview("user-1", {
      ...input,
      contactEmail: "",
    });
    expect(again.installId).toBe(preview.installId);
    expect(again.contactEmail).toBeNull();
  });

  test("once activated, the request names the customer with BlackArk's proof and carries no address", async () => {
    const trial = await importTrial();
    const { service } = harness([], { beforeActivation: true });
    expect(await service.verified()).toBe(true);
    const preview = await service.preview("user-1", {
      ...input,
      contactEmail: "maria@shop.example",
    });
    expect(preview.customerId).toBe("demo-shop");
    expect(preview.installId).toBe(trial.installId);
    expect(preview.proof).not.toBeNull();
    expect("contactEmail" in preview).toBe(false);
  });

  test("once activated, the signed-in person's own address goes with it, so the answer reaches them by email (Amgad's test, 15 Dec 2026)", async () => {
    await importTrial();
    const { service } = harness([], { beforeActivation: true });
    const preview = await service.preview("user-1", {
      ...input,
      replyEmail: " amgad@blackark.example ",
    });
    expect(preview.replyEmail).toBe("amgad@blackark.example");
    expect("contactEmail" in preview).toBe(false);
    // The address comes from the session, never from what the browser sends.
    const app = new Hono();
    app.route(
      "/api/support",
      supportRoutes(async (context, next) => {
        context.set(
          "actor" as never,
          { id: "user-1", email: "amgad@blackark.example" } as never,
        );
        await next();
      }, service),
    );
    const shown = await app.request("/api/support/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    expect((await shown.json()).payload.replyEmail).toBe(
      "amgad@blackark.example",
    );
    const forged = await app.request("/api/support/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, replyEmail: "someone@else.example" }),
    });
    expect(forged.status).toBe(400);
  });

  test("a short request is taken; an empty subject or message is refused, with which one (Amgad, 19 Dec 2026)", async () => {
    await importTrial();
    const { service } = harness([], { beforeActivation: true });
    const app = new Hono();
    app.route(
      "/api/support",
      supportRoutes(async (context, next) => {
        context.set("actor" as never, { id: "user-1" } as never);
        await next();
      }, service),
    );
    const ask = (body: Record<string, unknown>) =>
      app.request("/api/support/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, ...body }),
      });
    expect((await ask({ subject: "Bug", message: "It hangs." })).status).toBe(
      200,
    );
    const noMessage = await ask({ subject: "Bug", message: "   " });
    expect(noMessage.status).toBe(400);
    expect(((await noMessage.json()) as { error: string }).error).toBe(
      "Write what happened.",
    );
    const tooLong = await ask({ subject: "x".repeat(201) });
    expect(((await tooLong.json()) as { error: string }).error).toBe(
      "The subject is at most 200 characters and what happened at most 8,000.",
    );
    const noSubject = await ask({ subject: "", message: "It hangs." });
    expect(noSubject.status).toBe(400);
    expect(((await noSubject.json()) as { error: string }).error).toBe(
      "Write a subject.",
    );
  });

  test("the preview is exactly what is sent: the words, the install, and BlackArk's own proof", async () => {
    const trial = await importTrial();
    const { service, sent } = harness([{ status: 200, body: { case: 7 } }]);
    expect(await service.available()).toBe(true);
    const preview = await service.preview("user-1", input);
    expect(Object.keys(preview).sort()).toEqual([
      "appVersion",
      "customerId",
      "diagnostics",
      "installId",
      "language",
      "message",
      "proof",
      "replyEmail",
      "requestId",
      "subject",
      "urgent",
    ]);
    expect(preview).toMatchObject({
      customerId: "demo-shop",
      installId: trial.installId,
      diagnostics: null,
      proof: {
        kind: "profile",
        profile: trial.profile,
        signature: trial.signature,
      },
    });
    const made = await service.submit("user-1", input, preview.requestId);
    expect(made).toMatchObject({
      status: "sent",
      caseNumber: 7,
      id: preview.requestId,
    });
    // Exactly what the person read, the request id included.
    expect(sent[0]?.body).toEqual(preview);
    expect(sent[0]?.url).toBe("https://blackark.example/checkin/support/");
  });

  test("diagnostics only when ticked: version, system and scrubbed recent errors", async () => {
    await importTrial();
    const { service } = harness([]);
    const preview = await service.preview("user-1", {
      ...input,
      includeDiagnostics: true,
    });
    expect(preview.diagnostics).toEqual({
      appVersion: "0.1.49",
      os: "Windows 10.0.22631 (x64)",
      logs: [
        "2026-11-18T09:59:00.000Z error mailbox sign-in refused for [email]",
      ],
    });
  });

  test("when BlackArk cannot be reached it waits, and is sent again with the same id", async () => {
    await importTrial();
    const { service, sent } = harness([
      "unreachable",
      { status: 502, body: { error: "down" } },
      { status: 200, body: { case: 12 } },
    ]);
    const waiting = await service.submit("user-1", input);
    expect(waiting).toMatchObject({ status: "queued", caseNumber: null });
    expect(waiting.lastError).toContain("will be sent again");
    expect(await service.retry()).toBe(0);
    expect(await service.retry()).toBe(1);
    const [row] = await service.list("user-1");
    expect(row).toMatchObject({ status: "sent", caseNumber: 12 });
    expect(new Set(sent.map((one) => one.body.requestId))).toEqual(
      new Set([waiting.id]),
    );
    expect(await service.retry()).toBe(0);
    expect(sent).toHaveLength(3);
  });

  test("a request BlackArk refuses is not sent again", async () => {
    await importTrial();
    const { service, sent } = harness([{ status: 403, body: {} }]);
    expect((await service.submit("user-1", input)).status).toBe("refused");
    await service.retry();
    expect(sent).toHaveLength(1);
  });

  test("a person sees only their own requests; the routes check what is sent", async () => {
    await importTrial();
    const { service } = harness([
      { status: 200, body: { case: 1 } },
      { status: 200, body: { case: 2 } },
    ]);
    await service.submit("user-1", input);
    await service.submit("user-2", { ...input, subject: "Someone else's" });
    expect((await service.list("user-1")).map((one) => one.caseNumber)).toEqual(
      [1],
    );

    const app = new Hono();
    app.route(
      "/api/support",
      supportRoutes(async (context, next) => {
        context.set("actor" as never, { id: "user-1" } as never);
        await next();
      }, service),
    );
    const state = await (await app.request("/api/support")).json();
    expect(state).toMatchObject({ available: true, verified: true });
    expect(state.requests).toHaveLength(1);
    const bad = await app.request("/api/support/requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, subject: "" }),
    });
    expect(bad.status).toBe(400);
    const extra = await app.request("/api/support/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, conversation: "everything" }),
    });
    expect(extra.status).toBe(400);
    const notAnAddress = await app.request("/api/support/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, contactEmail: "maria at shop" }),
    });
    expect(notAnAddress.status).toBe(400);
  });
  test("replies: asked with this install's id and proof, and only those to the person's own requests come back", async () => {
    const trial = await importTrial();
    const board = {
      cases: [
        {
          case: 1,
          subject: "x",
          status: "waiting",
          openedAt: "2026-11-18T09:00:00.000Z",
          replies: [
            {
              at: "2026-11-18T09:30:00.000Z",
              language: "el",
              text: "Δοκιμάστε ξανά.",
              english: "Please try again.",
              author: "maria",
            },
          ],
        },
        { case: 2, status: "open", replies: [] },
        { case: "bad", replies: [] },
      ],
    };
    const { service, sent } = harness([
      { status: 200, body: { case: 1 } },
      { status: 200, body: { case: 2 } },
      { status: 200, body: board },
    ]);
    await service.submit("user-1", input);
    await service.submit("user-2", input);
    expect(await service.replies("user-1")).toEqual([
      {
        case: 1,
        status: "waiting",
        replies: [
          {
            at: "2026-11-18T09:30:00.000Z",
            language: "el",
            text: "Δοκιμάστε ξανά.",
            english: "Please try again.",
          },
        ],
      },
    ]);
    expect(sent[2]?.url).toBe(
      "https://blackark.example/checkin/support/replies/",
    );
    expect(sent[2]?.body).toEqual({
      customerId: "demo-shop",
      installId: trial.installId,
      proof: {
        kind: "profile",
        profile: trial.profile,
        signature: trial.signature,
      },
    });
    // Kept two minutes: the second person's view asks blackark.uk nothing more.
    expect((await service.replies("user-2"))?.map((one) => one.case)).toEqual([
      2,
    ]);
    expect(sent).toHaveLength(3);
  });

  test("replies before activation: the unverified install id and no proof; null when blackark.uk is down", async () => {
    const { service, sent } = harness(
      [
        { status: 200, body: { case: 4 } },
        { status: 502, body: {} },
      ],
      { beforeActivation: true },
    );
    expect(await service.replies("user-1")).toEqual([]);
    expect(sent).toHaveLength(0);
    await service.submit("user-1", { ...input, contactEmail: "" });
    expect(await service.replies("user-1")).toBeNull();
    expect(sent[1]?.body).toMatchObject({
      customerId: "unverified",
      proof: null,
    });
    expect(sent[1]?.body.installId).toBe(sent[0]?.body.installId);
  });
  test("24/7 Priority Support: asked with the install's proof; the offer, the plan and the buy page come back", async () => {
    const trial = await importTrial();
    const offer = {
      monthlyCents: 10000,
      currency: "eur",
      vat: "excluded",
      scope: {
        el: "Υποστήριξη 24/7: απάντηση μέσα σε 1 ώρα",
        en: "24/7 support: response within 1 hour, around the clock",
      },
    };
    const { service, sent } = harness([
      {
        status: 200,
        body: {
          offer,
          plan: null,
          buyUrl:
            "https://blackark.example/checkin/buy/?customer=demo-shop&support=247",
        },
      },
      {
        status: 200,
        body: {
          offer,
          plan: {
            status: "active",
            startedAt: "2026-11-24T10:00:00Z",
            paidUntil: "2026-12-24T10:00:00Z",
          },
          buyUrl:
            "https://blackark.example/checkin/buy/?customer=demo-shop&support=247",
        },
      },
    ]);
    const first = await service.priority();
    expect(first).toEqual({
      available: true,
      offer: { monthlyCents: 10000, vat: "excluded", scope: offer.scope },
      plan: null,
      buyUrl:
        "https://blackark.example/checkin/buy/?customer=demo-shop&support=247",
      chat: "off",
      error: null,
    });
    expect(sent[0]?.url).toBe(
      "https://blackark.example/checkin/support/priority/",
    );
    expect(sent[0]?.body).toEqual({
      customerId: "demo-shop",
      installId: trial.installId,
      proof: {
        kind: "profile",
        profile: trial.profile,
        signature: trial.signature,
      },
    });
    // Within the minute, BlackArk is not asked again; after paying, `fresh` asks.
    expect((await service.priority()).plan).toBeNull();
    expect(sent).toHaveLength(1);
    expect((await service.priority(true)).plan?.status).toBe("active");

    // A staff sub-profile sees the plan, never the buy page.
    for (const [subprofile, buyUrl] of [
      [true, null],
      [false, first.buyUrl],
    ] as const) {
      const app = new Hono();
      app.route(
        "/api/support",
        supportRoutes(
          async (context, next) => {
            context.set("actor" as never, { id: "user-1" } as never);
            await next();
          },
          service,
          async () => subprofile,
        ),
      );
      const view = await (await app.request("/api/support/priority")).json();
      expect(view.buyUrl).toBe(buyUrl);
      expect(view.offer).not.toBeNull();
    }
  });

  test("24/7 Priority Support before activation: not available, nothing is asked", async () => {
    const { service, sent } = harness([], { beforeActivation: true });
    expect(await service.priority()).toEqual({
      available: false,
      offer: null,
      plan: null,
      buyUrl: null,
      chat: "off",
      error: null,
    });
    expect(sent).toHaveLength(0);
  });

  test("24/7 Priority Support: an answer that is not one, or BlackArk down, says so", async () => {
    await importTrial();
    const { service } = harness([
      { status: 200, body: { offer: { monthlyCents: "100" }, buyUrl: "x" } },
      { status: 502, body: {} },
    ]);
    expect((await service.priority()).error).toContain("could not be reached");
    const down = await service.priority(true);
    expect(down.available).toBe(true);
    expect(down.offer).toBeNull();
  });
});

describe("live chat with BlackArk (19 and 22 Dec 2026)", () => {
  const answer = {
    chat: { status: "open", case: 4 },
    canWrite: true,
    messages: [
      { id: "m1", at: "2026-11-18T10:00:00Z", from: "customer", text: "Γεια" },
      { id: "m2", at: "2026-11-18T10:01:00Z", from: "blackark", text: "Hi" },
      { id: "m3", at: "not a time", from: "blackark", text: "dropped" },
      { id: "m4", at: "2026-11-18T10:02:00Z", from: "staff", text: "dropped" },
    ],
  };
  const message = {
    id: "5e6f7a8b-0000-4000-8000-0000000000d1",
    text: "Γεια σας",
  };

  test("sends the words with the install's proof and an id that says nothing about the person", async () => {
    const trial = await importTrial();
    const { service, sent } = harness([
      { status: 200, body: answer },
      { status: 200, body: answer },
    ]);
    const view = await service.chat("maria@shop.example", "el", message);
    expect(view).toEqual({
      status: "open",
      caseNumber: 4,
      canWrite: true,
      messages: [
        { id: "m1", at: "2026-11-18T10:00:00Z", from: "you", text: "Γεια" },
        { id: "m2", at: "2026-11-18T10:01:00Z", from: "blackark", text: "Hi" },
      ],
    });
    expect(sent[0]?.url).toBe("https://blackark.example/checkin/support/chat/");
    const { person, ...rest } = sent[0]?.body ?? {};
    expect(rest).toEqual({
      customerId: "demo-shop",
      installId: trial.installId,
      language: "el",
      appVersion: "0.1.49",
      proof: {
        kind: "profile",
        profile: trial.profile,
        signature: trial.signature,
      },
      message,
    });
    expect(person).toMatch(/^[0-9a-f]{64}$/);
    // Not to be worked out from what a colleague or an administrator can see.
    expect(person).not.toBe(
      createHash("sha256")
        .update(`chat:${trial.installId}:maria@shop.example`)
        .digest("hex"),
    );
    // A colleague on the same computer has a chat of their own; asking only looks.
    await service.chat("nikos@shop.example", "el");
    expect(sent[1]?.body.person).not.toBe(person);
    expect(sent[1]?.body.message).toBeNull();
  });

  test("says why when there is no answer, and needs an activated install, on a desktop too", async () => {
    for (const beforeActivation of [false, true]) {
      const { service, sent } = harness([], { beforeActivation });
      await expect(service.chat("a", "en")).rejects.toThrow("activated");
      expect(await service.chatAvailable("a")).toBe(false);
      expect(sent.length).toBe(0);
    }
    await importTrial();
    const { service } = harness([
      "unreachable",
      { status: 502 },
      { status: 200, body: { messages: "no" } },
      { status: 429 },
      { status: 403 },
      { status: 402 },
      { status: 503 },
    ]);
    for (const words of [
      "could not be reached",
      "could not be reached",
      "could not be reached",
      "many messages",
      "did not accept",
      "comes with 24/7 Priority Support",
      "not open now",
    ])
      await expect(service.chat("a", "en", message)).rejects.toThrow(words);
  });

  test("is shown only when BlackArk says that it is this customer's, asked every ten minutes", async () => {
    await importTrial();
    const priority = (chat?: string, plan: object | null = null) => ({
      status: 200,
      body: {
        offer: {
          monthlyCents: 10000,
          vat: "excluded",
          scope: { el: "24/7", en: "24/7" },
        },
        plan,
        buyUrl: "https://blackark.example/checkin/buy/",
        ...(chat ? { chat } : {}),
      },
    });
    const clock = { now: Date.parse("2026-12-22T10:00:00Z") };
    const { service, sent } = harness(
      [
        priority(),
        priority("offered"),
        priority("on"),
        "unreachable",
        priority("off"),
      ],
      { now: () => new Date(clock.now) },
    );
    const later = (minutes: number) => {
      clock.now += minutes * 60_000;
      return service.chatAvailable("a");
    };
    expect(await later(0)).toBe(false);
    expect(await later(5)).toBe(false);
    expect(sent.length).toBe(1);
    expect(await later(5)).toBe(false);
    expect(await later(10)).toBe(true);
    // Not reachable: as it was, and not asked again at once.
    expect(await later(10)).toBe(true);
    expect(await later(0)).toBe(true);
    expect(sent.length).toBe(4);
    expect(await later(2)).toBe(false);
    expect(sent.length).toBe(5);

    // 24/7 support has ended: whoever has a chat can still read it, and nobody else sees one.
    const ended = priority("offered", {
      status: "cancelled",
      startedAt: "2026-11-24T10:00:00Z",
      paidUntil: null,
    });
    const after = harness([
      ended,
      { status: 200, body: { ...answer, canWrite: false } },
      { status: 200, body: { chat: null, messages: [] } },
    ]);
    expect(await after.service.chatAvailable("maria")).toBe(true);
    expect(await after.service.chatAvailable("nikos")).toBe(false);
    expect(await after.service.chatAvailable("maria")).toBe(true);
    expect(after.sent.length).toBe(3);
  });

  test("over HTTP: only a proper message, for the signed-in person", async () => {
    await importTrial();
    const { service, sent } = harness([
      { status: 200, body: answer },
      { status: 200, body: answer },
    ]);
    const app = supportRoutes(async (context, next) => {
      context.set("actor", { id: "user-1" } as never);
      await next();
    }, service);
    const post = (body: unknown) =>
      app.request("/chat", { method: "POST", body: JSON.stringify(body) });
    for (const bad of [
      { ...message, language: "de" },
      { ...message, language: "en", text: "  " },
      { ...message, language: "en", text: "x".repeat(4001) },
      { ...message, language: "en", id: "1" },
      { ...message, language: "en", person: "someone else" },
    ])
      expect((await post(bad)).status).toBe(400);
    expect(sent.length).toBe(0);
    const good = await post({ ...message, language: "en" });
    expect(good.status).toBe(200);
    expect(
      ((await good.json()) as { chat: { messages: unknown[] } }).chat.messages
        .length,
    ).toBe(2);
    expect(sent[0]?.body).toMatchObject({ customerId: "demo-shop", message });
  });
});

/** Amgad, 28 Dec 2026: an answer of BlackArk is told inside the app, wherever the person is in it. */
describe("news: what BlackArk answered and the person has not read", () => {
  const board = (...at: string[]) => ({
    status: 200,
    body: {
      cases: [
        {
          case: 9,
          status: "waiting",
          replies: at.map((one) => ({ at: one, language: "en", text: "Hi" })),
        },
      ],
    },
  });
  /** BlackArk, by address: what each answers now, and how often it was asked. */
  function blackark(more: { minutes?: number } = {}) {
    const state = {
      minutes: more.minutes ?? 0,
      replies: board() as { status: number; body: unknown },
      priority: { status: 503, body: {} } as { status: number; body: unknown },
      chat: { status: 503, body: {} } as { status: number; body: unknown },
      asked: { replies: 0, priority: 0, chat: 0 },
    };
    const service = createSupportService(database, {
      version: "0.1.83",
      secret: "a secret of this server, for tests",
      url: "https://blackark.example/checkin/support/",
      now: () => new Date(NOW.getTime() + state.minutes * 60_000),
      fetch: (async (url: string) => {
        const what = /(replies|priority|chat)\/$/.exec(url)?.[1] as
          | "replies"
          | "priority"
          | "chat"
          | undefined;
        if (!what) return Response.json({ case: 9 });
        state.asked[what] += 1;
        return Response.json(state[what].body, { status: state[what].status });
      }) as unknown as typeof fetch,
    });
    return { state, service };
  }

  test("a reply is news for the person who wrote, until they have read it; a later one is news again", async () => {
    await importTrial();
    const first = "2026-11-18T10:05:00.000Z";
    const second = "2026-11-18T10:20:00.000Z";
    const { state, service } = blackark();
    state.replies = board(first);
    await service.submit("user-1", input);
    expect(await service.news("user-2")).toEqual({ cases: [], chat: null });
    expect(await service.news("user-1")).toEqual({
      cases: [{ case: 9, subject: input.subject, at: first }],
      chat: null,
    });
    await service.markSeen("user-2", { case: 9, at: second });
    expect((await service.news("user-1")).cases).toHaveLength(1);
    await service.markSeen("user-1", { case: 9, at: first });
    expect((await service.news("user-1")).cases).toEqual([]);
    state.minutes = 21;
    state.replies = board(first, second);
    expect((await service.news("user-1")).cases).toEqual([
      { case: 9, subject: input.subject, at: second },
    ]);
    // An older page left open does not make a read answer news again.
    await service.markSeen("user-1", { case: 9, at: second });
    await service.markSeen("user-1", { case: 9, at: first });
    expect((await service.news("user-1")).cases).toEqual([]);
  });
  test("BlackArk is asked every two minutes at most, however often the app looks, and an answer stays news while it cannot be reached", async () => {
    await importTrial();
    const { state, service } = blackark();
    state.replies = board("2026-11-18T10:05:00.000Z");
    // Nobody wrote yet: there is nothing to ask about.
    await service.news("user-1");
    expect(state.asked.replies).toBe(0);
    await service.submit("user-1", input);
    for (let look = 0; look < 6; look += 1) await service.news("user-1");
    expect(state.asked.replies).toBe(1);
    state.replies = { status: 429, body: {} };
    for (state.minutes = 3; state.minutes < 63; state.minutes += 1)
      expect((await service.news("user-1")).cases).toHaveLength(1);
    expect(state.asked.replies).toBeLessThanOrEqual(31);
    // A case of long ago is not watched any more.
    state.minutes = 91 * 24 * 60;
    const before = state.asked.replies;
    expect((await service.news("user-1")).cases).toEqual([]);
    expect(state.asked.replies).toBe(before);
  });

  const withPlan = {
    status: 200,
    body: {
      offer: {
        monthlyCents: 10_000,
        vat: "excluded",
        scope: { el: "Όλα", en: "All" },
      },
      plan: { status: "active", startedAt: "2026-11-01T00:00:00Z" },
      buyUrl: "https://blackark.uk/checkin/buy/",
      chat: "on",
    },
  };
  const chat = (
    ...messages: Array<[id: string, from: string, at: string]>
  ) => ({
    status: 200,
    body: {
      chat: messages.length ? { status: "open", case: 12 } : null,
      canWrite: true,
      messages: messages.map(([id, from, at]) => ({ id, from, at, text: "x" })),
    },
  });

  test("live chat: a person's answer is news, an automatic one is not, and it is over once read", async () => {
    await importTrial();
    const { state, service } = blackark();
    state.priority = withPlan;
    state.chat = chat(
      ["m1", "customer", "2026-11-18T10:00:00.000Z"],
      ["a1", "blackark", "2026-11-18T10:00:00.000Z"],
      ["m2", "customer", "2026-11-18T10:01:00.000Z"],
    );
    expect(await service.news("user-1")).toEqual({ cases: [], chat: null });
    state.minutes = 2;
    const at = "2026-11-18T10:01:30.000Z";
    state.chat = chat(
      ["m2", "customer", "2026-11-18T10:01:00.000Z"],
      ["r5", "blackark", at],
      // Written before they looked: the answer above it is still not read.
      ["m3", "customer", "2026-11-18T10:01:40.000Z"],
    );
    expect(await service.news("user-1")).toEqual({ cases: [], chat: { at } });
    await service.markSeen("user-1", { case: "chat", at });
    expect((await service.news("user-1")).chat).toBeNull();
  });

  test("live chat is looked at often just after a message, seldom when there is none, never without 24/7 support", async () => {
    await importTrial();
    const quiet = blackark();
    await quiet.service.news("user-1");
    expect(quiet.state.asked.chat).toBe(0);

    const { state, service } = blackark();
    state.priority = withPlan;
    state.chat = chat();
    for (state.minutes = 0; state.minutes < 9; state.minutes += 1)
      await service.news("user-1");
    expect(state.asked.chat).toBe(1);
    // They write: the next answer is looked for at once.
    state.chat = chat(["m1", "customer", "2026-11-18T10:09:00.000Z"]);
    await service.chat("user-1", "en", {
      id: "5e6f7a8b-0000-4000-8000-0000000000d1",
      text: "Hello",
    });
    const asked = state.asked.chat;
    state.minutes += 0.3;
    await service.news("user-1");
    expect(state.asked.chat).toBe(asked + 1);
  });

  test("over HTTP: the signed-in person's own news, and only a proper mark", async () => {
    await importTrial();
    const { state, service } = blackark();
    const at = "2026-11-18T10:05:00.000Z";
    state.replies = board(at);
    await service.submit("user-1", input);
    const app = new Hono();
    app.route(
      "/api/support",
      supportRoutes(async (context, next) => {
        context.set("actor" as never, { id: "user-1" } as never);
        await next();
      }, service),
    );
    const news = async () =>
      (await (await app.request("/api/support/news")).json()).news;
    const mark = async (body: unknown) =>
      (
        await app.request("/api/support/seen", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).status;
    expect((await news()).cases).toHaveLength(1);
    expect(await mark({ case: 9, at: "yesterday" })).toBe(400);
    expect(await mark({ case: "all", at })).toBe(400);
    expect(await mark({ case: 9, at, userId: "user-2" })).toBe(400);
    expect((await news()).cases).toHaveLength(1);
    expect(await mark({ case: 9, at })).toBe(200);
    expect(await news()).toEqual({ cases: [], chat: null });
  });
});
