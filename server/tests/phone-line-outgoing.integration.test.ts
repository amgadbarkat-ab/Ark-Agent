/**
 * Outgoing calls end to end on this machine (v0.1.72): the real Bun relay from `infra/phone-relay`
 * (billed, with a stand-in blackark.uk and a stand-in Twilio), this install's phone line, and a fake
 * speech service. Nothing dials Twilio or the speech service.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  type CallPart,
  costOf,
  createRelay,
  sha256Hex,
  twilioSignature,
} from "../../infra/phone-relay/relay";
import { createAgentProfileStore } from "../src/agents/profile-store";
import type { AuditEventInput } from "../src/audit";
import { createCredentialStore } from "../src/credentials";
import { createDatabase } from "../src/db/client";
import {
  agentPreferences,
  agentProfiles,
  agents,
  phoneCalls,
  phoneFeatures,
  phoneLine,
  users,
} from "../src/db/schema";
import type { SpeechSocket } from "../src/phone-line/bridge";
import { createPhoneLineService } from "../src/phone-line/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const encryptionKey = Buffer.alloc(32, 7).toString("base64");
const userId = `phone-out-${randomUUID()}`;
let agentId = "";
const accountSid = `AC${"1".repeat(32)}`;
const authToken = "relay-test-auth-token";
const billingUrl = "https://blackark.example/checkin/phone/";
const billingSecret = "relay-secret-for-tests-0123456789abcdef";
const rates = { incoming: 129, landline: 140, mobile: 193 };
const lineToken = "line-token-for-the-outgoing-test";
const lineNumber = "+302100000077";
const sid = (n: number) => `CA${String(n).padStart(32, "0")}`;
const events: AuditEventInput[] = [];

function fakeSpeech() {
  const sockets: (SpeechSocket & {
    sent: Record<string, unknown>[];
    emit: (event: Record<string, unknown>) => void;
  })[] = [];
  const connect = () => {
    const socket = {
      sent: [] as Record<string, unknown>[],
      onopen: null as (() => void) | null,
      onmessage: null as ((event: { data: unknown }) => void) | null,
      onclose: null as (() => void) | null,
      onerror: null as (() => void) | null,
      send(data: string) {
        socket.sent.push(JSON.parse(data));
      },
      close() {
        socket.onclose?.();
      },
      emit(event: Record<string, unknown>) {
        socket.onmessage?.({ data: JSON.stringify(event) });
      },
    };
    sockets.push(socket);
    queueMicrotask(() => socket.onopen?.());
    return socket;
  };
  return { sockets, connect };
}

const until = async (check: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await Bun.sleep(15);
  }
  expect(await check()).toBe(true);
};

const bank = { balance: 10_000 };
const asked: Record<string, unknown>[] = [];
const created: URLSearchParams[] = [];
const redirects: string[] = [];
let nextSid = 700;
let base = "";
const relay = createRelay({
  accountSid,
  authToken,
  get publicBaseUrl() {
    return base;
  },
  lines: () => [
    {
      name: "outgoing-test",
      number: lineNumber,
      tokenSha256: sha256Hex(lineToken),
      fallback: "+306900000001",
      customerId: "demo-phone",
    },
  ],
  billing: { url: billingUrl, secret: billingSecret },
  fetch: (async (url: string, init: RequestInit) => {
    if (url === billingUrl) {
      const headers = init.headers as Record<string, string>;
      const body = String(init.body);
      const expected = createHmac("sha256", billingSecret)
        .update(`${headers["x-ark-time"]}.${body}`)
        .digest("hex");
      if (headers["x-ark-signature"] !== expected)
        return new Response("{}", { status: 403 });
      const request = JSON.parse(body);
      asked.push(request);
      if (request.action === "charge")
        bank.balance -= costOf(request.parts as CallPart[], rates);
      return Response.json({
        customerId: "demo-phone",
        balanceMils: bank.balance,
        state: "ok",
        minutesLeftAtLeast: Math.floor(bank.balance / rates.mobile),
        topUpUrl: "https://blackark.example/checkin/buy/?topup=1",
        rates,
      });
    }
    if (url.endsWith("/Calls.json")) {
      created.push(new URLSearchParams(String(init.body)));
      return Response.json({ sid: sid(nextSid++) }, { status: 201 });
    }
    redirects.push(decodeURIComponent(String(init.body)));
    return new Response("{}");
  }) as typeof fetch,
  log: () => undefined,
});
const relayServer = Bun.serve({
  port: 0,
  fetch: relay.fetch,
  websocket: relay.websocket,
});
base = `http://localhost:${relayServer.port}`;

const speech = fakeSpeech();
const service = createPhoneLineService(database, {
  credentials: createCredentialStore(database),
  encryptionKey,
  auditStore: { insert: async (event) => void events.push(event) },
  employee: async (owner, id) =>
    owner === userId && id === agentId
      ? {
          name: "Υποδοχή",
          title: "Front Desk",
          instruction: "Never give medical advice.",
        }
      : null,
  business: async () => "Demo Clinic",
  blockAmka: async () => true,
  allowed: async () => true,
  connectSpeech: speech.connect,
  allowInsecureRelay: true,
});

const signed = (path: string, params: Record<string, string>) =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": twilioSignature(
        authToken,
        `${base}${path}`,
        params,
      ),
    },
    body: new URLSearchParams(params).toString(),
  });
const outgoingStatus = (callId: string, status: string, seconds: number) =>
  signed("/twilio/status", {
    AccountSid: accountSid,
    CallSid: callId,
    CallStatus: status,
    CallDuration: String(seconds),
    Direction: "outbound-api",
    From: lineNumber,
    To: "+302107654321",
  });

/** Twilio answers an outgoing call: its media stream starts with the key the TwiML gave. */
async function answered(form: URLSearchParams, callId: string) {
  const key = /name="key" value="([^"]+)"/.exec(form.get("Twiml") ?? "")?.[1];
  const twilio = new WebSocket(
    `ws://localhost:${relayServer.port}/twilio/media`,
  );
  await new Promise((resolve) => {
    twilio.onopen = resolve;
  });
  twilio.send(
    JSON.stringify({
      event: "start",
      start: {
        callSid: callId,
        streamSid: "MZ7",
        customParameters: { key, direction: "outgoing" },
      },
    }),
  );
  return twilio;
}

afterAll(async () => {
  await service.stop();
  void relayServer.stop(true);
  await database.delete(phoneCalls).where(eq(phoneCalls.lineId, "line"));
  await database.delete(phoneLine);
  await database.delete(phoneFeatures);
  if (agentId) {
    await database
      .delete(agentPreferences)
      .where(eq(agentPreferences.agentId, agentId));
    await database
      .delete(agentProfiles)
      .where(eq(agentProfiles.agentId, agentId));
    await database.delete(agents).where(eq(agents.id, agentId));
  }
  await database.delete(users).where(eq(users.id, userId));
  await database.$client.close();
});

describe("outgoing calls through the phone line (v0.1.72)", () => {
  test("off until an administrator allows them; then an approved call is dialled, spoken by the employee and charged", async () => {
    await database
      .insert(users)
      .values({ id: userId, email: `${userId}@example.test`, name: "Admin" });
    agentId = (
      await createAgentProfileStore(database, undefined).create(
        { id: userId, role: "admin" },
        {
          name: "Υποδοχή",
          title: "Front Desk",
          roleDescription: "Answers the phone.",
          visibility: "private",
          systemPrompt: "Never give medical advice.",
        },
      )
    ).id;
    service.start();
    await service.save(userId, {
      relayUrl: base,
      lineToken,
      speechKey: "sk-test-speech-key",
      agentId,
      speechModel: "gpt-realtime",
      voice: "marin",
      greeting: "Demo Clinic, καλημέρα σας.",
      hours: null,
      enabled: true,
    });
    await until(async () => (await service.settings())?.status === "connected");

    expect(await service.features()).toEqual({
      outgoingCalls: false,
      approvalCalls: false,
    });
    expect(await service.outgoingAllowed()).toBe(false);
    await service.setFeatures(userId, { outgoingCalls: true });
    expect(await service.outgoingAllowed()).toBe(true);
    expect(events.map((e) => e.eventType)).toContain("phone.features_changed");

    const outcome = await service.dial({
      to: "+302107654321",
      purpose: "Confirm Friday's appointment at 10:00",
      agentId,
      ownerUserId: userId,
      approvalId: "apr_test",
    });
    expect(outcome).toEqual({ ok: true, callId: sid(700) });
    expect(created[0]?.get("To")).toBe("+302107654321");
    expect(created[0]?.get("From")).toBe(lineNumber);
    const placed = events.find((e) => e.eventType === "phone.outgoing_placed");
    expect(placed?.payload).toMatchObject({
      call: sid(700),
      agent: agentId,
      approval: "apr_test",
    });
    const [row] = await database
      .select()
      .from(phoneCalls)
      .where(eq(phoneCalls.callId, sid(700)));
    expect(row).toMatchObject({
      direction: "outgoing",
      fromNumber: "+302107654321",
      agentId,
    });

    const before = speech.sockets.length;
    const twilio = await answered(created[0] as URLSearchParams, sid(700));
    await until(() => speech.sockets.length > before);
    const socket = speech.sockets.at(-1);
    await until(() => (socket?.sent.length ?? 0) >= 2);
    const session = socket?.sent[0] as {
      session: { instructions: string; tools: { name: string }[] };
    };
    expect(session.session.instructions).toContain(
      "Confirm Friday's appointment at 10:00",
    );
    expect(session.session.instructions).toContain("Demo Clinic");
    expect(session.session.instructions).toContain("never a sales call");
    expect(session.session.instructions).not.toContain(
      "You make no outgoing calls",
    );
    // On an outgoing call there is nobody to put the callee through to.
    expect(session.session.tools.map((tool) => tool.name)).toEqual([
      "end_call",
    ]);
    const opening = JSON.stringify(socket?.sent[1]);
    expect(opening).toContain("Υποδοχή");
    expect(opening).toContain("Demo Clinic");

    socket?.emit({
      type: "response.function_call_arguments.done",
      name: "end_call",
      call_id: "e1",
      arguments: JSON.stringify({ summary: "Appointment confirmed." }),
    });
    await until(
      async () =>
        (
          await database
            .select()
            .from(phoneCalls)
            .where(eq(phoneCalls.callId, sid(700)))
        )[0]?.summary === "Appointment confirmed.",
      7000,
    );
    twilio.close();
    asked.length = 0;
    await outgoingStatus(sid(700), "completed", 50);
    await until(() => asked.some((a) => a.action === "charge"));
    expect(asked.find((a) => a.action === "charge")).toMatchObject({
      callId: sid(700),
      parts: [{ kind: "landline", seconds: 50 }],
    });
  }, 15_000);

  test("what the relay refuses is not dialled, and is recorded", async () => {
    const outcome = await service.dial({
      to: "+30901234567",
      purpose: "Win a prize",
      agentId,
      ownerUserId: userId,
      approvalId: "apr_test2",
    });
    expect(outcome).toEqual({ ok: false, reason: "number" });
    expect(
      events.some(
        (e) =>
          e.eventType === "phone.outgoing_refused" &&
          (e.payload as { reason?: string }).reason === "number",
      ),
    ).toBe(true);
  });

  test("a call nobody answers is logged as not answered and not charged", async () => {
    const outcome = await service.dial({
      to: "+306912345678",
      purpose: "Tell them the order is ready",
      agentId,
      ownerUserId: userId,
      approvalId: "apr_test3",
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    asked.length = 0;
    await outgoingStatus(outcome.callId, "no-answer", 0);
    await until(
      async () =>
        (
          await database
            .select()
            .from(phoneCalls)
            .where(eq(phoneCalls.callId, outcome.callId))
        )[0]?.outcome === "no_answer",
    );
    expect(asked.filter((a) => a.action === "charge")).toEqual([]);
  });

  test("a call about a medical result opens with a request to phone the business, and nothing on it says the result", async () => {
    const result = "Η βιοψία της βγήκε αρνητική";
    const outcome = await service.dial({
      to: "+302107654321",
      purpose: result,
      agentId,
      ownerUserId: userId,
      approvalId: "apr_test4",
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    const before = speech.sockets.length;
    const twilio = await answered(
      created.at(-1) as URLSearchParams,
      outcome.callId,
    );
    await until(() => speech.sockets.length > before);
    const socket = speech.sockets.at(-1);
    await until(() => (socket?.sent.length ?? 0) >= 2);
    const everything = JSON.stringify(socket?.sent);
    expect(everything).not.toContain(result);
    expect(everything).not.toContain("βιοψία");
    expect(JSON.stringify(socket?.sent[1])).toContain("να μας τηλεφωνήσετε");
    twilio.close();
    await outgoingStatus(outcome.callId, "completed", 10);
  }, 15_000);

  test("a waiting approval rings its owner: the call reads out each line, and the keypad answers it", async () => {
    const said: string[] = [];
    const keys: string[] = [];
    let endedCall = "";
    let pinDone = false;
    service.useApprovalCalls({
      answered: async (callId) => {
        said.push(`answered ${callId}`);
        return "Enter your PIN, then press the hash key.";
      },
      digit: async (_callId, digit) => {
        keys.push(digit);
        if (digit === "#") {
          pinDone = true;
          return { say: "Press 1 to approve.", ended: false };
        }
        if (pinDone && digit === "1")
          return { say: "Approved. Goodbye.", ended: true };
        return null;
      },
      ended: async (callId) => {
        endedCall = callId;
      },
    });
    await service.setFeatures(userId, { approvalCalls: true });
    expect(await service.approvalCallsOn()).toBe(true);
    // The administrator's switch under Admin, then Phone approval leaves an audit row (#56).
    expect(
      events.some(
        (e) =>
          e.eventType === "phone.features_changed" &&
          e.actorUserId === userId &&
          (e.payload as { approvalCalls?: boolean }).approvalCalls === true,
      ),
    ).toBe(true);
    const outcome = await service.ringForApproval({
      to: "+306912345678",
      callId: "call_approval_1",
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    const form = created.at(-1) as URLSearchParams;
    expect(form.get("To")).toBe("+306912345678");
    const before = speech.sockets.length;
    const twilio = await answered(form, outcome.callId);
    await until(() => speech.sockets.length > before);
    const socket = speech.sockets.at(-1);
    await until(() => said.length === 1);
    expect(said).toEqual(["answered call_approval_1"]);
    // The speech session reads lines only: no tools, and it does not answer on its own.
    await until(() => (socket?.sent.length ?? 0) >= 2);
    const session = socket?.sent[0] as {
      session: {
        tools?: unknown[];
        audio: { input: { turn_detection: unknown } };
      };
    };
    expect(session.session.tools ?? []).toEqual([]);
    expect(session.session.audio.input.turn_detection).toBeNull();
    expect(JSON.stringify(socket?.sent.at(-1))).toContain(
      "Enter your PIN, then press the hash key.",
    );
    for (const digit of ["1", "2", "3", "4", "#"])
      twilio.send(JSON.stringify({ event: "dtmf", dtmf: { digit } }));
    await until(() =>
      JSON.stringify(socket?.sent).includes("Press 1 to approve."),
    );
    twilio.send(JSON.stringify({ event: "dtmf", dtmf: { digit: "1" } }));
    await until(() =>
      JSON.stringify(socket?.sent).includes("Approved. Goodbye."),
    );
    expect(keys).toEqual(["1", "2", "3", "4", "#", "1"]);
    // No digit pressed ever reaches the speech service.
    expect(JSON.stringify(socket?.sent)).not.toContain("1234");
    twilio.close();
    await outgoingStatus(outcome.callId, "completed", 20);
    await until(() => endedCall === "call_approval_1", 8000);
  }, 15_000);
});
