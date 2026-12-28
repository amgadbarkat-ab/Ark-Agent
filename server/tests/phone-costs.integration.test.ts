/**
 * What a call cost, and the month, from BlackArk's ledger to the app's call list. Real, on this
 * machine: the check-in Worker's phone route and its ledger, the phone relay billing against it, and
 * this install's phone line connected to the relay. Twilio's signed webhooks are sent by the test.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { testWorker } from "../../infra/checkin-worker/test-helpers";
import {
  createRelay,
  type Line,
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
import { createPhoneLineService } from "../src/phone-line/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const userId = `phone-costs-${randomUUID()}`;
const RELAY_SECRET = "relay-secret-for-the-costs-0123456789abcdef";
const accountSid = `AC${"3".repeat(32)}`;
const authToken = "phone-costs-auth-token";
const tokens = {
  paid: "phone-costs-paid-line-token",
  test: "phone-costs-test-line-token",
};
const callId = (n: number) => `CA${n.toString(16).padStart(32, "0")}`;
const paid: Line = {
  name: "paid-line",
  number: "+302105550001",
  tokenSha256: sha256Hex(tokens.paid),
  fallback: "+306905550001",
  customerId: "demo-costs",
};
const unpaid: Line = {
  name: "test-line",
  number: "+302105550002",
  tokenSha256: sha256Hex(tokens.test),
};

const until = async (check: () => boolean | Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await Bun.sleep(20);
  }
  expect(await check()).toBe(true);
};

const blackark = testWorker({ relay_secret: RELAY_SECRET });
blackark.clock.now = Math.floor(Date.now() / 1000);
let relayBase = "";
const relay = createRelay({
  accountSid,
  authToken,
  get publicBaseUrl() {
    return relayBase;
  },
  lines: () => [paid, unpaid],
  billing: {
    url: "https://blackark.uk/checkin/phone/",
    secret: RELAY_SECRET,
  },
  fetch: (async (url: string, init: RequestInit) =>
    url.startsWith("https://blackark.uk")
      ? blackark.call("/checkin/phone/", init)
      : new Response("{}")) as typeof fetch,
  log: () => undefined,
  alert: async () => undefined,
});
const relayServer = Bun.serve({
  port: 0,
  fetch: relay.fetch,
  websocket: relay.websocket,
});
relayBase = `http://localhost:${relayServer.port}`;

function twilioPosts(path: string, params: Record<string, string>) {
  return fetch(`${relayBase}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": twilioSignature(
        authToken,
        `${relayBase}${path}`,
        params,
      ),
    },
    body: new URLSearchParams(params).toString(),
  });
}
const ended = (n: number, seconds: number) =>
  twilioPosts("/twilio/status", {
    AccountSid: accountSid,
    CallSid: callId(n),
    CallStatus: "completed",
    CallDuration: String(seconds),
    To: paid.number,
  });

const service = createPhoneLineService(database, {
  credentials: createCredentialStore(database),
  encryptionKey: Buffer.alloc(32, 9).toString("base64"),
  auditStore: { insert: async () => undefined },
  employee: async () => ({
    name: "Reception",
    title: "Front Desk",
    instruction: "Be brief.",
  }),
  business: async () => "Demo Costs",
  blockAmka: async () => true,
  allowed: async () => true,
  allowInsecureRelay: true,
});

let agentId = "";
beforeAll(async () => {
  await database
    .insert(users)
    .values({ id: userId, email: `${userId}@example.test`, name: "Admin" });
  agentId = (
    await createAgentProfileStore(database, undefined).create(
      { id: userId, role: "admin" },
      {
        name: "Reception",
        title: "Front Desk",
        roleDescription: "Answers the phone.",
        visibility: "private",
        systemPrompt: "Be brief.",
      },
    )
  ).id;
  // The ledger's tables are made by the first request; the account is then credited directly.
  await blackark.post("/checkin/phone/", "{}");
  blackark.db.exec(
    "INSERT INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES ('demo-costs', 23400, 'a')",
  );
});

afterAll(async () => {
  await service.stop();
  await relayServer.stop(true);
  await database.delete(phoneCalls);
  await database.delete(phoneLine);
  await database
    .delete(agentPreferences)
    .where(eq(agentPreferences.agentId, agentId));
  await database
    .delete(agentProfiles)
    .where(eq(agentProfiles.agentId, agentId));
  await database.delete(agents).where(eq(agents.id, agentId));
  await database.delete(users).where(eq(users.id, userId));
  await database.$client.close();
});

const settings = (token: string) => ({
  relayUrl: relayBase,
  lineToken: token,
  speechKey: "speech-key-for-tests",
  agentId,
  speechModel: "speech-test",
  voice: "voice",
  greeting: "Hello.",
  hours: null,
  enabled: true,
});

const shown = async (id: string) =>
  (await service.lines()).find((one) => one.id === id);

test("the app shows what the ledger took for a call and for the month, and which line has no balance", async () => {
  await service.start();
  const free = await service.add(userId, settings(tokens.test));
  await until(async () => (await shown(free.id))?.unbilled === true);
  expect((await service.lines())[0]?.balance).toBeNull();

  const line = await service.add(userId, settings(tokens.paid));
  await until(
    async () => (await shown(line.id))?.balance?.balanceMils === 23_400,
  );
  const connected = await shown(line.id);
  expect(connected?.unbilled).toBe(false);
  expect(connected?.balance?.month).toEqual({ minutes: 0, mils: 0 });

  await database.insert(phoneCalls).values([
    {
      callId: callId(1),
      lineId: line.id,
      agentId,
      fromNumber: "+306912345678",
      outcome: "answered",
    },
    // The same id under another line: a line's report touches only its own calls.
    {
      callId: callId(2),
      lineId: free.id,
      agentId,
      fromNumber: "+306912345679",
      outcome: "answered",
    },
  ]);
  await ended(1, 75);
  const call = async (number: string) =>
    (await service.calls()).find((one) => one.fromNumber === number);
  await until(async () => (await call("+306912345678"))?.costMils === 258);
  expect(await call("+306912345678")).toMatchObject({
    durationSeconds: 75,
    chargedMinutes: 2,
    costMils: 258,
  });
  await until(async () => (await shown(line.id))?.balance?.month?.mils === 258);
  expect((await shown(line.id))?.balance).toMatchObject({
    balanceMils: 23_400 - 258,
    month: { minutes: 2, mils: 258 },
  });

  await ended(2, 60);
  await until(async () => (await shown(line.id))?.balance?.month?.mils === 387);
  expect(await call("+306912345679")).toMatchObject({
    chargedMinutes: null,
    costMils: null,
  });
});
