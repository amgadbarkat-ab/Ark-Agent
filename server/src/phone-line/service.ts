/**
 * The business's own phone line on this install (#109).
 *
 * SET UP once by an administrator: BlackArk's relay address and the line token it issued, the speech
 * key the customer chose, which digital employees answer, the greeting, and the opening hours. Both
 * secrets go into the vault, encrypted; the row holds pointers.
 *
 * SEVERAL NUMBERS, SEVERAL EMPLOYEES (Amgad, 4 Dec 2026: a call centre). Each number the business
 * orders from BlackArk is a line of its own, with its own token; the first is "line". Each line is
 * answered by a group of employees: every new call goes to the one with the fewest live calls, so
 * five employees take five calls at once, one each, and a sixth caller is still answered.
 *
 * RUNNING. While a line is set up and switched on, this install keeps one outgoing WebSocket to the
 * relay for it and answers each call it is handed with {@link startCallBridge}. One process per
 * database holds the lines (a Postgres advisory lock), so a second process never answers the same call.
 *
 * KEPT. Per call: the time, the caller's number, how long it lasted, the outcome, a one-line summary
 * and any callback. No audio and no transcript.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { type AuditStore, recordAuditEvent } from "../audit";
import {
  type CredentialSecretReader,
  type CredentialStore,
  decryptCredentialForUse,
  encryptSecret,
} from "../credentials";
import type { Database } from "../db/client";
import { type PhoneLineHours, phoneCalls, phoneLine } from "../db/schema";
import {
  type CallRecord,
  phoneRules,
  type SpeechConnect,
  startCallBridge,
} from "./bridge";

/** The first number's line. Each further number is `line-<8 hex>`. */
export const FIRST_LINE = "line";
/** Who may answer one number, at most; and how many numbers one install holds. */
export const MAX_ANSWERING = 20;
export const MAX_LINES = 20;

export function isLineId(id: string): boolean {
  return /^line(-[0-9a-f]{8})?$/.test(id);
}
export const NOT_ORDERED =
  "Phone answering is a paid add-on. BlackArk switches it on for this business once it is ordered.";
const LOCK_KEY = 7_109_000_001;

export type PhoneLineInput = {
  relayUrl: string;
  lineToken?: string;
  speechKey?: string;
  /** The administrator's label for the number, such as "Reception". */
  name?: string;
  /** Who answers, when one employee does; `agentIds` wins when it is given. */
  agentId: string;
  /** Everyone who answers this number, in order. */
  agentIds?: string[];
  speechModel: string;
  voice: string;
  greeting: string;
  hours: PhoneLineHours | null;
  enabled: boolean;
};

export type PhoneLineView = {
  id: string;
  name: string;
  /** The order on blackark.uk this number came from, when it was bought in the app. */
  orderId: string | null;
  relayUrl: string;
  agentId: string;
  agentIds: string[];
  speechModel: string;
  voice: string;
  greeting: string;
  hours: PhoneLineHours | null;
  enabled: boolean;
  status: "connected" | "connecting" | "off" | "refused";
  /** A sentence for the settings page when the relay refused or could not be reached. */
  problem: string | null;
  /** The prepaid phone balance (v0.1.47), as the relay last reported it. Null: not billed. */
  balance: PhoneBalanceView | null;
};

/**
 * The prepaid phone balance (#109, v0.1.47), kept by BlackArk and passed on by the relay after each
 * call and when this install connects. Money in mils (1/1000 euro, excl. VAT).
 */
export type PhoneBalanceView = {
  balanceMils: number;
  /** ok; low: the last hour; empty: cannot pay a minute, so calls are not answered. */
  state: "ok" | "low" | "empty";
  /** At the mobile rate, so never more than what is left. */
  minutesLeftAtLeast: number;
  /** BlackArk's page that opens a Stripe checkout for 5 more hours. */
  topUpUrl: string;
  receivedAt: string;
};

/** A `phone.balance` message from the relay, or null when it is not one. */
export function phoneBalanceFrom(
  message: Record<string, unknown>,
  now = new Date(),
): PhoneBalanceView | null {
  const state = message.state;
  if (
    typeof message.balanceMils !== "number" ||
    !Number.isInteger(message.balanceMils) ||
    (state !== "ok" && state !== "low" && state !== "empty") ||
    typeof message.topUpUrl !== "string"
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(message.topUpUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const minutes =
    typeof message.minutesLeftAtLeast === "number" &&
    Number.isFinite(message.minutesLeftAtLeast)
      ? Math.max(0, Math.floor(message.minutesLeftAtLeast))
      : 0;
  return {
    balanceMils: message.balanceMils,
    state,
    minutesLeftAtLeast: minutes,
    topUpUrl: url.toString(),
    receivedAt: now.toISOString(),
  };
}

export type PhoneCallView = {
  id: string;
  /** The number's line, and who answered; null for calls from before several lines. */
  lineId: string | null;
  agentId: string | null;
  fromNumber: string;
  startedAt: string;
  durationSeconds: number | null;
  outcome: string;
  summary: string;
  callback: {
    name: string;
    number: string;
    reason: string;
    done: boolean;
  } | null;
};

export class PhoneLineRefusedError extends Error {}

/** Whether `at` falls inside the opening hours, in Athens time. No hours: always open. */
export function isOpen(hours: PhoneLineHours | null, at = new Date()): boolean {
  if (!hours || Object.keys(hours).length === 0) return true;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Athens",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    get("weekday"),
  );
  const now = `${get("hour")}:${get("minute")}`;
  const today = hours[String(day) as keyof PhoneLineHours];
  return Boolean(today && now >= today.from && now < today.to);
}

/** The relay's install socket, from its https address. */
export function lineSocketUrl(
  relayUrl: string,
  allowInsecure = false,
): string | null {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch {
    return null;
  }
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (allowInsecure && url.protocol === "http:") url.protocol = "ws:";
  else return null;
  if (url.username || url.password || url.search || url.hash) return null;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/line`;
  return url.href;
}

type Employee = {
  name: string;
  title: string;
  instruction: string;
};

export function createPhoneLineService(
  database: Database,
  dependencies: {
    credentials: CredentialStore & CredentialSecretReader;
    encryptionKey: string;
    auditStore: AuditStore;
    /** The employee's name, title and standing instruction, read as the line's owner. */
    employee: (
      ownerUserId: string,
      agentId: string,
    ) => Promise<Employee | null>;
    /** The business's name, for the greeting rules: the trial's customer, or the deployment's. */
    business: () => Promise<string>;
    /** Whether the AMKA guard applies (the trial profile's `mailBlockAmka`). */
    blockAmka: () => Promise<boolean>;
    /**
     * Whether phone answering is switched on for this customer: a paid add-on BlackArk signs into
     * the trial profile (#109, MD 15 Nov). Off, nothing is saved, nothing connects, and a call that
     * still arrives goes straight to the fallback number.
     */
    allowed: () => Promise<boolean>;
    connectSpeech?: SpeechConnect;
    /** Tests only: a relay on http://localhost. */
    allowInsecureRelay?: boolean;
    openSocket?: (url: string, token: string) => WebSocket;
  },
) {
  const { credentials, encryptionKey, auditStore } = dependencies;
  let balance: PhoneBalanceView | null = null;
  let stopped = true;
  let releaseLock: (() => Promise<void>) | null = null;
  let locking: Promise<boolean> | null = null;

  /** One relay connection per line. */
  type Connection = {
    socket: WebSocket | null;
    status: PhoneLineView["status"];
    problem: string | null;
    retry: ReturnType<typeof setTimeout> | null;
    backoff: number;
  };
  const connections = new Map<string, Connection>();
  function connection(lineId: string): Connection {
    let found = connections.get(lineId);
    if (!found) {
      found = {
        socket: null,
        status: "off",
        problem: null,
        retry: null,
        backoff: 1000,
      };
      connections.set(lineId, found);
    }
    return found;
  }

  /** Live calls, and calls given to an employee whose session is still opening. */
  type Live = {
    lineId: string;
    agentId: string;
    bridge: ReturnType<typeof startCallBridge> | null;
  };
  const live = new Map<string, Live>();

  const openSocket =
    dependencies.openSocket ??
    ((url: string, token: string) =>
      new WebSocket(url, {
        headers: { authorization: `Bearer ${token}` },
      } as never));

  type Row = typeof phoneLine.$inferSelect;

  async function load(lineId: string): Promise<Row | null> {
    const [row] = await database
      .select()
      .from(phoneLine)
      .where(eq(phoneLine.id, lineId));
    return row ?? null;
  }

  /** Every line, the first number first, then by name. */
  async function loadAll(): Promise<Row[]> {
    const rows = await database.select().from(phoneLine);
    return rows.sort((a, b) =>
      a.id === FIRST_LINE
        ? -1
        : b.id === FIRST_LINE
          ? 1
          : a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }

  /** Who answers a line: its group, or the one employee of a line saved before groups. */
  function group(row: Row): string[] {
    return row.agentIds.length > 0 ? row.agentIds : [row.agentId];
  }

  async function secret(id: string): Promise<string> {
    return decryptCredentialForUse(encryptionKey, credentials, id);
  }

  async function storeSecret(
    lineId: string,
    kind: "line-token" | "speech-key",
    value: string,
  ): Promise<string> {
    // The first line keeps the names it always had; each further line has its own.
    const keyId = lineId === FIRST_LINE ? kind : `${kind}:${lineId}`;
    const key = { kind: "connector" as const, provider: "phone-line", keyId };
    const stored = {
      ...key,
      metadata: { purpose: kind, line: lineId },
      encryptedValue: await encryptSecret(encryptionKey, value),
    };
    const found = await credentials.findLiveByKey(key);
    const saved = found
      ? await credentials.rotate({ ...stored, previousCredentialId: found.id })
      : await credentials.create(stored);
    return saved.id;
  }

  function view(row: Row | null): PhoneLineView | null {
    if (!row) return null;
    const state = connection(row.id);
    return {
      id: row.id,
      name: row.name,
      orderId: row.orderId,
      relayUrl: row.relayUrl,
      agentId: row.agentId,
      agentIds: group(row),
      speechModel: row.speechModel,
      voice: row.voice,
      greeting: row.greeting,
      hours: row.hours ?? null,
      enabled: row.enabled,
      status: row.enabled ? state.status : "off",
      problem: row.enabled ? state.problem : null,
      balance,
    };
  }

  async function save(
    actorUserId: string,
    input: PhoneLineInput,
    lineId: string = FIRST_LINE,
    orderId?: string,
  ): Promise<PhoneLineView> {
    if (!isLineId(lineId)) throw new PhoneLineRefusedError("No such line.");
    if (!(await dependencies.allowed())) {
      throw new PhoneLineRefusedError(NOT_ORDERED);
    }
    if (!lineSocketUrl(input.relayUrl, dependencies.allowInsecureRelay)) {
      throw new PhoneLineRefusedError(
        "The relay address must start with https://.",
      );
    }
    const answering = [
      ...new Set(
        (input.agentIds?.length ? input.agentIds : [input.agentId]).filter(
          (id) => typeof id === "string" && id.length > 0,
        ),
      ),
    ];
    if (answering.length === 0) {
      throw new PhoneLineRefusedError(
        "Choose at least one digital employee to answer.",
      );
    }
    if (answering.length > MAX_ANSWERING) {
      throw new PhoneLineRefusedError(
        `At most ${MAX_ANSWERING} digital employees answer one number.`,
      );
    }
    for (const agentId of answering) {
      if (!(await dependencies.employee(actorUserId, agentId))) {
        throw new PhoneLineRefusedError(
          "That digital employee is not one of yours.",
        );
      }
    }
    const existing = await load(lineId);
    if (!existing && !input.lineToken) {
      throw new PhoneLineRefusedError(
        "Enter the line token and the speech key.",
      );
    }
    const lineCredentialId = input.lineToken
      ? await storeSecret(lineId, "line-token", input.lineToken)
      : (existing?.lineCredentialId as string);
    let speechCredentialId = existing?.speechCredentialId ?? null;
    if (input.speechKey) {
      speechCredentialId = await storeSecret(
        lineId,
        "speech-key",
        input.speechKey,
      );
    } else if (!speechCredentialId) {
      // A further number keeps the business's speech key from a line it already has.
      const other = (await loadAll()).find((row) => row.id !== lineId);
      if (!other) {
        throw new PhoneLineRefusedError(
          "Enter the line token and the speech key.",
        );
      }
      speechCredentialId = await storeSecret(
        lineId,
        "speech-key",
        await secret(other.speechCredentialId),
      );
    }
    const values = {
      id: lineId,
      name: (input.name ?? existing?.name ?? "").trim().slice(0, 60),
      orderId: orderId ?? existing?.orderId ?? null,
      relayUrl: input.relayUrl,
      agentId: answering[0] as string,
      agentIds: answering,
      ownerUserId: actorUserId,
      lineCredentialId,
      speechCredentialId,
      speechModel: input.speechModel,
      voice: input.voice,
      greeting: input.greeting,
      hours: input.hours,
      enabled: input.enabled,
      updatedAt: new Date(),
    };
    await database
      .insert(phoneLine)
      .values(values)
      .onConflictDoUpdate({ target: phoneLine.id, set: values });
    await recordAuditEvent(auditStore, {
      eventType: "phone.line_saved",
      targetType: "phone_line",
      targetId: lineId,
      actorUserId,
      payload: {
        agent: answering[0],
        agents: answering,
        enabled: input.enabled,
        relay: new URL(input.relayUrl).host,
        lineTokenChanged: Boolean(input.lineToken),
        speechKeyChanged: Boolean(input.speechKey),
      },
    });
    restart(lineId);
    return view(await load(lineId)) as PhoneLineView;
  }

  /** A further number the business ordered: a new line, with the token BlackArk gave for it. */
  async function add(
    actorUserId: string,
    input: PhoneLineInput,
    /** The order on blackark.uk, for a number bought in the app (numbers.ts). */
    orderId?: string,
  ): Promise<PhoneLineView> {
    const rows = await loadAll();
    if (rows.length >= MAX_LINES) {
      throw new PhoneLineRefusedError(
        `This computer answers at most ${MAX_LINES} numbers.`,
      );
    }
    if (!input.lineToken) {
      throw new PhoneLineRefusedError(
        "Enter the line token BlackArk gave for this number.",
      );
    }
    const lineId = rows.some((row) => row.id === FIRST_LINE)
      ? `line-${randomBytes(4).toString("hex")}`
      : FIRST_LINE;
    return save(actorUserId, input, lineId, orderId);
  }

  async function remove(
    actorUserId: string,
    lineId: string = FIRST_LINE,
  ): Promise<void> {
    const row = isLineId(lineId) ? await load(lineId) : null;
    if (!row) return;
    await database.delete(phoneLine).where(eq(phoneLine.id, lineId));
    await credentials.revoke(row.lineCredentialId).catch(() => undefined);
    await credentials.revoke(row.speechCredentialId).catch(() => undefined);
    await recordAuditEvent(auditStore, {
      eventType: "phone.line_removed",
      targetType: "phone_line",
      targetId: lineId,
      actorUserId,
      payload: {},
    });
    hangUp(lineId);
    connections.delete(lineId);
  }

  async function calls(limit = 50): Promise<PhoneCallView[]> {
    const rows = await database
      .select()
      .from(phoneCalls)
      .orderBy(desc(phoneCalls.startedAt))
      .limit(Math.min(Math.max(limit, 1), 200));
    return rows.map((row) => ({
      id: row.id,
      lineId: row.lineId,
      agentId: row.agentId,
      fromNumber: row.fromNumber,
      startedAt: row.startedAt.toISOString(),
      durationSeconds: row.durationSeconds,
      outcome: row.outcome,
      summary: row.summary,
      callback: row.callbackReason
        ? {
            name: row.callbackName ?? "",
            number: row.callbackNumber ?? "",
            reason: row.callbackReason,
            done: row.callbackDoneAt !== null,
          }
        : null,
    }));
  }

  async function markCallbackDone(id: string): Promise<boolean> {
    const done = await database
      .update(phoneCalls)
      .set({ callbackDoneAt: new Date() })
      .where(and(eq(phoneCalls.id, id), isNull(phoneCalls.callbackDoneAt)))
      .returning({ id: phoneCalls.id });
    return done.length > 0;
  }

  // ---- answering ------------------------------------------------------------------------------

  const sendToRelay = (lineId: string, message: Record<string, unknown>) => {
    const socket = connections.get(lineId)?.socket;
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify(message));
  };

  /** How many calls an employee has now, on any line, counting those still opening. */
  function busy(agentId: string): number {
    let count = 0;
    for (const call of live.values()) if (call.agentId === agentId) count++;
    return count;
  }

  async function answer(lineId: string, callId: string, from: string) {
    const row = await load(lineId);
    const refuse = async (reason: string) => {
      live.delete(callId);
      sendToRelay(lineId, { type: "transfer", callId });
      await recordAuditEvent(auditStore, {
        eventType: "phone.line_refused",
        targetType: "phone_line",
        targetId: lineId,
        initiator: { kind: "deployment" },
        payload: { call: callId, reason },
      });
    };
    if (!(await dependencies.allowed())) return refuse("the add-on is not on");
    if (!row?.enabled) return refuse("the line is switched off");
    const present: { agentId: string; employee: Employee }[] = [];
    for (const agentId of group(row)) {
      const employee = await dependencies.employee(row.ownerUserId, agentId);
      if (employee) present.push({ agentId, employee });
    }
    // Chosen and held in one step, with nothing awaited between: two calls arriving together never
    // both go to the same employee while another is free.
    const chosen = present.reduce<(typeof present)[number] | null>(
      (best, one) =>
        !best || busy(one.agentId) < busy(best.agentId) ? one : best,
      null,
    );
    if (!chosen) return refuse("the answering employees are gone");
    live.set(callId, { lineId, agentId: chosen.agentId, bridge: null });
    let apiKey: string;
    try {
      apiKey = await secret(row.speechCredentialId);
    } catch {
      return refuse("the speech key is unusable");
    }
    const afterHours = !isOpen(row.hours ?? null);
    const blockAmka = await dependencies.blockAmka();
    await database
      .insert(phoneCalls)
      .values({
        callId,
        lineId,
        agentId: chosen.agentId,
        fromNumber: from.slice(0, 32),
      })
      .onConflictDoNothing();
    await recordAuditEvent(auditStore, {
      eventType: "phone.call_answered",
      targetType: "phone_line",
      targetId: lineId,
      initiator: { kind: "deployment" },
      payload: { call: callId, agent: chosen.agentId, afterHours },
    });
    if (!live.has(callId)) return; // the call ended while its session was opening
    const instructions = [
      phoneRules({
        business: await dependencies.business(),
        employee: chosen.employee.name,
        title: chosen.employee.title,
        afterHours,
        blockAmka,
      }),
      "",
      "Your standing instruction follows.",
      chosen.employee.instruction,
    ].join("\n");
    const bridge = startCallBridge({
      callId,
      from,
      model: row.speechModel,
      apiKey,
      voice: row.voice,
      instructions,
      greeting: row.greeting,
      blockAmka,
      afterHours,
      relay: (message) => sendToRelay(lineId, message),
      connect: dependencies.connectSpeech,
      onEnd: (record) => {
        live.delete(callId);
        void logEnd(lineId, callId, record);
      },
    });
    const held = live.get(callId);
    if (held) held.bridge = bridge;
    else bridge.ended();
  }

  async function logEnd(lineId: string, callId: string, record: CallRecord) {
    await database
      .update(phoneCalls)
      .set({
        endedAt: new Date(),
        outcome: record.outcome,
        summary: record.summary.slice(0, 300),
        ...(record.callback
          ? {
              callbackName: record.callback.name,
              callbackNumber: record.callback.number,
              callbackReason: record.callback.reason,
            }
          : {}),
      })
      .where(eq(phoneCalls.callId, callId));
    await recordAuditEvent(auditStore, {
      eventType: "phone.call_ended",
      targetType: "phone_line",
      targetId: lineId,
      initiator: { kind: "deployment" },
      payload: { call: callId, outcome: record.outcome },
    });
  }

  /** Ends this line's calls, here and in their speech sessions. */
  function hangUp(lineId: string) {
    const state = connections.get(lineId);
    if (state?.retry) clearTimeout(state.retry);
    const old = state?.socket;
    if (state) state.socket = null;
    old?.close(1000);
    for (const [callId, call] of live) {
      if (call.lineId !== lineId) continue;
      live.delete(callId);
      call.bridge?.ended();
    }
  }

  function onRelayMessage(lineId: string, raw: unknown) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    const state = connection(lineId);
    const callId = typeof message.callId === "string" ? message.callId : "";
    const call = callId ? live.get(callId) : undefined;
    // A line acts only on its own calls.
    const own = call && call.lineId === lineId ? call : undefined;
    switch (message.type) {
      case "hello":
        state.status = "connected";
        state.problem = null;
        state.backoff = 1000;
        return;
      case "call.start":
        if (callId && !call) {
          void answer(
            lineId,
            callId,
            typeof message.from === "string" ? message.from : "",
          ).catch((error) => {
            live.delete(callId);
            console.error(
              "Phone line: could not answer a call:",
              error instanceof Error ? error.message : error,
            );
            sendToRelay(lineId, { type: "transfer", callId });
          });
        }
        return;
      case "media":
        if (typeof message.payload === "string")
          own?.bridge?.audio(message.payload);
        return;
      case "call.end":
        if (own && !own.bridge) live.delete(callId);
        own?.bridge?.ended();
        return;
      case "phone.balance":
        balance = phoneBalanceFrom(message) ?? balance;
        return;
      case "call.status":
        if (
          callId &&
          typeof message.duration === "number" &&
          message.duration > 0
        ) {
          void database
            .update(phoneCalls)
            .set({ durationSeconds: Math.round(message.duration) })
            .where(
              and(eq(phoneCalls.callId, callId), eq(phoneCalls.lineId, lineId)),
            )
            .catch(() => undefined);
        }
        return;
    }
  }

  /** One lock for all the lines; asked once at a time, so lines connecting together share it. */
  function takeLock(): Promise<boolean> {
    if (releaseLock) return Promise.resolve(true);
    locking ??= (async () => {
      const client = database.$client as unknown as {
        reserve?: () => Promise<{
          (
            strings: TemplateStringsArray,
            ...values: unknown[]
          ): Promise<{ locked: boolean }[]>;
          release: () => void;
        }>;
      };
      if (!client.reserve) return true;
      const reserved = await client.reserve();
      const [row] =
        await reserved`select pg_try_advisory_lock(${LOCK_KEY}) as locked`;
      if (!row?.locked) {
        reserved.release();
        return false;
      }
      releaseLock = async () => {
        await reserved`select pg_advisory_unlock(${LOCK_KEY})`.catch(
          () => undefined,
        );
        reserved.release();
      };
      return true;
    })().finally(() => {
      locking = null;
    });
    return locking;
  }

  function schedule(lineId: string) {
    if (stopped) return;
    const state = connection(lineId);
    if (state.retry) clearTimeout(state.retry);
    state.retry = setTimeout(() => void connect(lineId), state.backoff);
    state.backoff = Math.min(state.backoff * 2, 30_000);
  }

  async function connect(lineId: string) {
    if (stopped) return;
    const state = connection(lineId);
    try {
      const row = await load(lineId);
      if (!row?.enabled || !(await dependencies.allowed())) {
        state.status = "off";
        return;
      }
      if (!(await takeLock())) {
        // Another process on this database holds the lines; check again later.
        state.status = "connecting";
        state.backoff = 30_000;
        return schedule(lineId);
      }
      const url = lineSocketUrl(row.relayUrl, dependencies.allowInsecureRelay);
      if (!url) {
        state.status = "refused";
        state.problem = "The relay address must start with https://.";
        return;
      }
      const token = await secret(row.lineCredentialId);
      if (stopped || !connections.has(lineId)) return;
      state.status = "connecting";
      const opened = openSocket(url, token);
      state.socket = opened;
      opened.onmessage = (event) => onRelayMessage(lineId, event.data);
      opened.onclose = (event) => {
        if (state.socket !== opened) return;
        state.socket = null;
        for (const [callId, call] of live) {
          if (call.lineId !== lineId) continue;
          live.delete(callId);
          call.bridge?.ended();
        }
        if (event.code === 4000) {
          // Another install connected for this line: it answers now, and this one stands down.
          state.status = "refused";
          state.problem = "Another computer is answering this line now.";
          return;
        }
        state.status = "connecting";
        if (event.code !== 1000) {
          state.problem =
            "The relay could not be reached, or it refused this line token. Trying again.";
        }
        schedule(lineId);
      };
      opened.onerror = () => undefined;
    } catch (error) {
      state.status = "connecting";
      state.problem = "The relay could not be reached. Trying again.";
      console.error(
        "Phone line:",
        error instanceof Error ? error.message : error,
      );
      schedule(lineId);
    }
  }

  function restart(lineId: string) {
    if (stopped) return;
    const state = connection(lineId);
    const old = state.socket;
    state.socket = null;
    old?.close(1000);
    state.backoff = 1000;
    void connect(lineId);
  }

  return {
    /** The first number's line, as before several numbers. */
    async settings(): Promise<PhoneLineView | null> {
      return view(await load(FIRST_LINE));
    },
    /** Every number this business has here, the first first. */
    async lines(): Promise<PhoneLineView[]> {
      return (await loadAll()).map((row) => view(row) as PhoneLineView);
    },
    /** Whether the add-on is on here; the app shows the Phone line section only then. */
    allowed: () => dependencies.allowed(),
    save,
    add,
    remove,
    calls,
    markCallbackDone,
    /** Starts answering every line set up. Safe to call once at start. */
    start() {
      stopped = false;
      void loadAll().then((rows) => {
        for (const row of rows) void connect(row.id);
      });
    },
    async stop() {
      stopped = true;
      for (const lineId of [...connections.keys()]) hangUp(lineId);
      for (const call of live.values()) call.bridge?.ended();
      live.clear();
      await releaseLock?.();
      releaseLock = null;
    },
    /** For tests. */
    get liveCalls() {
      return live.size;
    },
  };
}

export type PhoneLineService = ReturnType<typeof createPhoneLineService>;
