/**
 * A call centre on the business's phone lines (Amgad, 4 Dec 2026, for Eurodiagnosi): one number
 * answered by several digital employees, each new call going to the least busy one, and more than
 * one number on the same install, each its own line with its own employees.
 *
 * The real relay from `infra/phone-relay` with two lines, a fake Twilio in front of it, this install
 * behind it, and a fake speech service. Nothing dials Twilio or OpenAI.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import {
  createRelay,
  sha256Hex,
  twilioSignature,
} from "../../infra/phone-relay/relay";
import { createAgentProfileStore } from "../src/agents/profile-store";
import { createCredentialStore } from "../src/credentials";
import { createDatabase } from "../src/db/client";
import {
  agentPreferences,
  agentProfiles,
  agents,
  phoneCalls,
  phoneLine,
  users,
} from "../src/db/schema";
import type { SpeechSocket } from "../src/phone-line/bridge";
import { createPhoneLineService } from "../src/phone-line/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const encryptionKey = Buffer.alloc(32, 9).toString("base64");
const owner = `phone-centre-${randomUUID()}`;
const accountSid = `AC${"2".repeat(32)}`;
const authToken = "relay-centre-auth-token";
const firstToken = "line-token-for-the-first-number-0001";
const secondToken = "line-token-for-the-second-number-002";
const FIRST_NUMBER = "+302100000011";
const SECOND_NUMBER = "+302100000022";

/** Three employees on two numbers: the first number shared by Anna and Petros, the second Maria's. */
const EMPLOYEES: Record<string, string> = {};
const id = { anna: "", petros: "", maria: "" };

beforeAll(async () => {
  await database
    .insert(users)
    .values({ id: owner, email: `${owner}@example.test`, name: "Admin" });
  const store = createAgentProfileStore(database, undefined);
  for (const [key, name] of [
    ["anna", "Anna"],
    ["petros", "Petros"],
    ["maria", "Maria"],
  ] as const) {
    const made = await store.create(
      { id: owner, role: "admin" },
      {
        name,
        title: "Phone desk",
        roleDescription: "Answers the phone.",
        visibility: "private",
        systemPrompt: "Be brief.",
      },
    );
    id[key] = made.id;
    EMPLOYEES[made.id] = name;
  }
});

function fakeSpeech() {
  const sockets: (SpeechSocket & { sent: Record<string, unknown>[] })[] = [];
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
    };
    sockets.push(socket);
    queueMicrotask(() => socket.onopen?.());
    return socket;
  };
  return { sockets, connect };
}

const until = async (check: () => boolean | Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await Bun.sleep(15);
  }
  expect(await check()).toBe(true);
};

let base = "";
const relay = createRelay({
  accountSid,
  authToken,
  get publicBaseUrl() {
    return base;
  },
  lines: () => [
    {
      name: "centre-one",
      number: FIRST_NUMBER,
      tokenSha256: sha256Hex(firstToken),
      fallback: "+306900000011",
    },
    {
      name: "centre-two",
      number: SECOND_NUMBER,
      tokenSha256: sha256Hex(secondToken),
      fallback: "+306900000022",
    },
  ],
  fetch: (async () => new Response("{}")) as typeof fetch,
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
  auditStore: { insert: async () => undefined },
  employee: async (user, id) =>
    user === owner && EMPLOYEES[id]
      ? { name: EMPLOYEES[id], title: "Phone desk", instruction: "Be brief." }
      : null,
  business: async () => "Demo Clinic",
  blockAmka: async () => true,
  allowed: async () => true,
  connectSpeech: speech.connect,
  allowInsecureRelay: true,
});

const callIds: string[] = [];
const twilioSockets: WebSocket[] = [];

/** Twilio rings the relay on `to`, and opens the call's media stream. */
async function ring(to: string) {
  const callId = `CA${randomUUID().replaceAll("-", "")}`;
  callIds.push(callId);
  const params = {
    AccountSid: accountSid,
    CallSid: callId,
    From: "+306912345678",
    To: to,
  };
  const twiml = await (
    await fetch(`${base}/twilio/voice`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSignature(
          authToken,
          `${base}/twilio/voice`,
          params,
        ),
      },
      body: new URLSearchParams(params).toString(),
    })
  ).text();
  const key = /name="key" value="([^"]+)"/.exec(twiml)?.[1] ?? "";
  expect(key).not.toBe("");
  const twilio = new WebSocket(
    `ws://localhost:${relayServer.port}/twilio/media`,
  );
  twilioSockets.push(twilio);
  await new Promise((resolve) => {
    twilio.onopen = resolve;
  });
  twilio.send(
    JSON.stringify({
      event: "start",
      start: {
        callSid: callId,
        streamSid: `MZ${callId}`,
        customParameters: { key },
      },
    }),
  );
  return callId;
}

/** Who answered the n-th call: the employee named in its speech session's instructions. */
async function answeredBy(index: number): Promise<string> {
  await until(() => (speech.sockets[index]?.sent.length ?? 0) >= 1);
  const session = speech.sockets[index]?.sent[0] as {
    session?: { instructions?: string };
  };
  const instructions = String(session.session?.instructions ?? "");
  const found = Object.values(EMPLOYEES).filter((name) =>
    instructions.includes(`as ${name},`),
  );
  return found.join(",");
}

const line = (overrides: Record<string, unknown>) => ({
  relayUrl: base,
  speechKey: "sk-centre-speech-key",
  agentId: id.anna,
  speechModel: "gpt-realtime",
  voice: "marin",
  greeting: "Demo Clinic, καλημέρα σας.",
  hours: null,
  enabled: true,
  ...overrides,
});

afterAll(async () => {
  for (const socket of twilioSockets) socket.close();
  await service.stop();
  void relayServer.stop(true);
  for (const callId of callIds)
    await database.delete(phoneCalls).where(like(phoneCalls.callId, callId));
  await database.delete(phoneLine);
  const made = Object.keys(EMPLOYEES);
  if (made.length) {
    await database
      .delete(agentPreferences)
      .where(inArray(agentPreferences.agentId, made));
    await database
      .delete(agentProfiles)
      .where(inArray(agentProfiles.agentId, made));
    await database.delete(agents).where(inArray(agents.id, made));
  }
  await database.delete(users).where(eq(users.id, owner));
  await database.$client.close();
});

describe("a call centre on the phone lines (Amgad, 4 Dec)", () => {
  test("one number answered by several employees gives each new call to the least busy one", async () => {
    await database.delete(phoneLine);
    service.start();
    const saved = await service.save(
      owner,
      line({
        lineToken: firstToken,
        name: "Reception",
        agentIds: [id.anna, id.petros],
      }),
    );
    expect(saved.agentIds).toEqual([id.anna, id.petros]);
    expect(saved.name).toBe("Reception");
    await until(async () => (await service.settings())?.status === "connected");

    await ring(FIRST_NUMBER);
    expect(await answeredBy(0)).toBe("Anna");
    await ring(FIRST_NUMBER);
    // Anna is on a call: the next one goes to Petros, so nobody waits behind her.
    expect(await answeredBy(1)).toBe("Petros");
    await ring(FIRST_NUMBER);
    // Both busy with one call each: the line still answers, with the first of the least busy.
    expect(await answeredBy(2)).toBe("Anna");
  }, 20_000);

  test("a second number is a line of its own, answered by its own employees", async () => {
    const second = await service.add(
      owner,
      line({
        lineToken: secondToken,
        name: "Results",
        agentIds: [id.maria],
        // The business's speech key is kept from the first line when none is typed.
        speechKey: undefined,
      }),
    );
    expect(second.id).not.toBe("line");
    const lines = await service.lines();
    expect(lines.map((one) => one.name)).toEqual(["Reception", "Results"]);
    expect(JSON.stringify(lines)).not.toContain(secondToken);
    expect(JSON.stringify(lines)).not.toContain("sk-centre-speech-key");
    await until(async () =>
      (await service.lines()).every((one) => one.status === "connected"),
    );

    const before = speech.sockets.length;
    await ring(SECOND_NUMBER);
    expect(await answeredBy(before)).toBe("Maria");
  }, 20_000);

  test("an employee not of this owner is refused, and an empty group is refused", async () => {
    await expect(
      service.save(owner, line({ agentIds: [id.anna, "someone-else"] })),
    ).rejects.toThrow("not one of yours");
    await expect(
      service.save(owner, line({ agentId: "", agentIds: [] })),
    ).rejects.toThrow();
  });

  test("removing one number leaves the other answering", async () => {
    const second = (await service.lines()).find(
      (one) => one.name === "Results",
    );
    if (!second) throw new Error("no second line");
    await service.remove(owner, second.id);
    const lines = await service.lines();
    expect(lines.map((one) => one.id)).toEqual(["line"]);
    expect(lines[0]?.status).toBe("connected");
  }, 20_000);
});
