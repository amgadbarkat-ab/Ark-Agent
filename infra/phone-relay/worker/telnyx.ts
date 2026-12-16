/**
 * Telnyx on the Workers phone relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not limited to
 * Twilio). A line marked `provider: "telnyx"` takes its calls through Telnyx Call Control, and the
 * install hears exactly what it hears for a Twilio call: the same `CA…` call ids, `call.start`,
 * base64 μ-law 8 kHz media frames, `call.status`, `call.end`.
 *
 * WHY CALL CONTROL, not TeXML: every step the relay takes mid-call (stop the stream, put the caller
 * through, say one sentence and end, hang up) is one documented Call Control command on the call's
 * id, and its webhooks are JSON with one Ed25519 signature scheme. Bidirectional μ-law media
 * streaming is a parameter of `answer` and `dial`.
 *
 * HOW. The line object keeps its Twilio logic; it still decides by answering in TwiML. This module
 * reads that TwiML (only the few bodies the relay itself writes: Reject, Say+Hangup, Dial to the
 * line's fallback, Connect+Stream, Hangup) and issues the matching Telnyx commands. Anything else is
 * hung up (fail closed). Telnyx's webhooks are turned back into the Twilio forms the line object
 * already takes (`/voice`, `/status`, `/dialed`), and the media socket's frames into Twilio's.
 *
 * TRUST. A webhook counts only with a valid `telnyx-signature-ed25519` over `{timestamp}|{body}`,
 * made with the account's key (`TELNYX_PUBLIC_KEY`), a timestamp within 5 minutes, and BlackArk's
 * Call Control app (`TELNYX_CONNECTION_ID`). The media socket needs the one-time key the signed
 * `answer` handed out, and a valid signature on the upgrade when Telnyx sends one; with
 * TELNYX_REQUIRE_MEDIA_SIGNATURE "true", always (T2). Requests to Telnyx's API never follow a redirect.
 *
 * IDS. A Telnyx call is known to the install and to blackark.uk as `CA` + the first 32 hex of
 * SHA-256("telnyx:" + call_control_id): the same call always has the same id, so blackark.uk takes
 * its charge once, and it practically never equals a Twilio CallSid (a 128-bit hash collision).
 *
 * CHARGES (Security Engineer, T1, 16 Dec 2026). Telnyx's webhooks can be lost, late or out of order,
 * and can arrive while the relay still waits for Telnyx to take an outgoing call. So: an outgoing
 * call counts as answered from its verified stream start if call.answered is lost; a forwarded leg
 * from call.bridged (its own or its caller's); an answer that comes after the hang-up charges then;
 * events for a call not yet stored are kept and applied when it is; and a webhook counts as handled
 * only once its handling has finished. blackark.uk books each `call:<id>:<kind>` once, so a late
 * charge can never be a second one.
 */
import { E164, SORRY, sha256HexWeb, type TwilioEvent } from "../core";
import type { Env, Platform, SqlStorage } from "./types";

export const TELNYX_API = "https://api.telnyx.com/v2";
/** Telnyx speaks Greek only through a provider's Greek voice; Azure's is listed in Telnyx's docs. */
export const TELNYX_VOICE = "Azure.el-GR-AthinaNeural";
/** How far a webhook's timestamp may be from now (Telnyx's own advice: 5 minutes). */
export const TELNYX_TOLERANCE_S = 300;
/** How long the forwarded leg may ring, as Twilio's <Dial> default. */
const FORWARD_RING_SECONDS = 30;
const DAY_MS = 24 * 3600_000;
/** How long events for a call not yet stored (dial() still waiting for Telnyx) are kept. */
const EARLY_MS = 10 * 60_000;
/** The hang-up after a last sentence is sent this often until Telnyx's call.hangup (T3). */
export const TELNYX_BYE_RETRY_MS = 5_000;
/** ...and at most this many times (10 minutes at 5 s), then it is left to Telnyx's own limits. */
const BYE_TRIES = 120;
/** The line object that keeps the sorry calls (no line's): not a valid line name, so no line's. */
export const TELNYX_SORRY_OBJECT = "~telnyx-sorry";

const encoder = new TextEncoder();

/** Whether every Telnyx setting is there; until then only Telnyx's routes answer 503. */
export function telnyxReady(env: Env): boolean {
  return Boolean(
    env.TELNYX_PUBLIC_KEY?.trim() &&
      env.TELNYX_API_KEY?.trim() &&
      /^[A-Za-z0-9_-]{1,64}$/.test(env.TELNYX_CONNECTION_ID?.trim() ?? ""),
  );
}

/** The `CA…` id the install and blackark.uk know a Telnyx call by. */
export async function telnyxCallId(callControlId: string): Promise<string> {
  return `CA${(await sha256HexWeb(`telnyx:${callControlId}`)).slice(0, 32)}`;
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const raw = atob(text.trim());
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function toBase64(text: string): string {
  let raw = "";
  for (const byte of encoder.encode(text)) raw += String.fromCharCode(byte);
  return btoa(raw);
}

/**
 * Whether Telnyx signed `{timestamp}|{signed}` with the account's key, within the time window. The
 * key is as Mission Control shows it: base64 of the 32-byte key (or of its SPKI form).
 */
export async function verifyTelnyx(
  publicKey: string | undefined,
  signature: string | null,
  timestamp: string | null,
  signed: string,
  now = Date.now(),
): Promise<boolean> {
  if (!publicKey || !signature || !timestamp) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TELNYX_TOLERANCE_S)
    return false;
  const key = fromBase64(publicKey);
  const sig = fromBase64(signature);
  if (!key || !sig || sig.length !== 64) return false;
  if (key.length !== 32 && key.length !== 44) return false;
  try {
    const imported = await crypto.subtle.importKey(
      key.length === 32 ? "raw" : "spki",
      key,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      imported,
      sig,
      encoder.encode(`${timestamp}|${signed}`),
    );
  } catch {
    return false;
  }
}

/** What the relay keeps in a command's client_state; Telnyx hands it back on every later webhook. */
export type ClientState = {
  /** The line's name: where later webhooks of the call go. */
  l?: string;
  /** The one-time media key, and the caller's number for the install (as Twilio's <Parameter>). */
  k?: string;
  f?: string;
  /** A forwarded leg: the `CA…` id of the call it was put through from. */
  fwd?: string;
  /** End the call when the sentence ends. */
  bye?: 1;
  /** A number that is no line: say the sorry once answered. */
  s?: 1;
};

export function encodeState(value: ClientState): string {
  return toBase64(JSON.stringify(value));
}

export function decodeState(text: unknown): ClientState {
  if (typeof text !== "string" || text.length === 0 || text.length > 2048)
    return {};
  try {
    const raw = fromBase64(text);
    const value = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
    return value && typeof value === "object" ? (value as ClientState) : {};
  } catch {
    return {};
  }
}

export type TelnyxPayload = {
  call_control_id?: string;
  connection_id?: string;
  client_state?: string;
  direction?: string;
  from?: string;
  to?: string;
  hangup_cause?: string;
};

export type TelnyxEvent = {
  id: string;
  type: string;
  /** When it happened, by Telnyx's clock (ms). */
  at: number;
  payload: TelnyxPayload;
};

/** A Call Control webhook's body, or null. */
export function parseTelnyxEvent(text: string): TelnyxEvent | null {
  try {
    const data = (JSON.parse(text) as { data?: Record<string, unknown> })?.data;
    const payload = data?.payload as TelnyxPayload | undefined;
    if (
      !data ||
      typeof data.event_type !== "string" ||
      typeof data.id !== "string" ||
      !payload ||
      typeof payload !== "object" ||
      typeof payload.call_control_id !== "string" ||
      payload.call_control_id.length > 256
    )
      return null;
    const at = Date.parse(String(data.occurred_at ?? ""));
    return {
      id: data.id.slice(0, 128),
      type: data.event_type,
      at: Number.isFinite(at) ? at : Date.now(),
      payload,
    };
  } catch {
    return null;
  }
}

/** The stream every Telnyx call gets: inbound μ-law 8 kHz, and μ-law back, as Twilio's. */
export function streamParams(streamUrl: string) {
  return {
    stream_url: streamUrl,
    stream_track: "inbound_track",
    stream_codec: "PCMU",
    stream_bidirectional_mode: "rtp",
    stream_bidirectional_codec: "PCMU",
    // A dropped stream is not reconnected: the one-time key is spent, as with Twilio.
    enable_reconnect: false,
  };
}

/**
 * A request to Telnyx's API with the key. It never follows a redirect (the key would go with it),
 * and a 3xx is not `ok`, so it counts as a failure.
 */
function telnyxFetch(
  platform: Platform,
  env: Env,
  url: string,
  body: Record<string, unknown>,
): Promise<Response | null> {
  return platform
    .fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.TELNYX_API_KEY?.trim() ?? ""}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "manual",
    })
    .catch(() => null);
}

/** One Call Control command on a call. True when Telnyx took it. */
export async function telnyxCommand(
  platform: Platform,
  env: Env,
  callControlId: string,
  action: string,
  body: Record<string, unknown> = {},
): Promise<boolean> {
  const response = await telnyxFetch(
    platform,
    env,
    `${TELNYX_API}/calls/${encodeURIComponent(callControlId)}/actions/${action}`,
    body,
  );
  return Boolean(response?.ok);
}

/** The Greek words of a <Say>, for Telnyx's speak. */
function unxml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export type TwimlStep =
  | { kind: "reject" }
  | { kind: "hangup" }
  | { kind: "say"; text: string; hangup: boolean }
  | { kind: "dial"; to: string }
  | { kind: "stream"; key: string; from: string; after: string };

/**
 * What the relay's own TwiML asks for. Only the bodies `core.ts` and the line object write are
 * understood; anything else is a hang-up.
 */
export function readTwiml(document: string): TwimlStep {
  const body = document
    .replace(/^<\?xml[^>]*\?>/, "")
    .replace(/^<Response>/, "")
    .replace(/<\/Response>$/, "");
  if (body.startsWith("<Reject")) return { kind: "reject" };
  const stream = /^<Connect><Stream [^>]*>(.*?)<\/Stream><\/Connect>(.*)$/.exec(
    body,
  );
  if (stream) {
    const params: Record<string, string> = {};
    for (const [, name, value] of (stream[1] ?? "").matchAll(
      /<Parameter name="([^"]+)" value="([^"]*)"\/>/g,
    ))
      params[name as string] = unxml(value as string);
    return {
      kind: "stream",
      key: params.key ?? "",
      from: params.from ?? "",
      after: stream[2] ?? "",
    };
  }
  const say = /^<Say[^>]*>([^<]*)<\/Say>(.*)$/.exec(body);
  if (say)
    return {
      kind: "say",
      text: unxml(say[1] ?? ""),
      hangup: (say[2] ?? "").includes("<Hangup/>"),
    };
  const dial = /^<Dial[^>]*>([^<]*)<\/Dial>/.exec(body);
  if (dial && E164.test(unxml(dial[1] ?? "")))
    return { kind: "dial", to: unxml(dial[1] ?? "") };
  return { kind: "hangup" };
}

// ---- the media socket ----------------------------------------------------------------------------

type TelnyxFrame = {
  event?: string;
  stream_id?: string;
  start?: {
    call_control_id?: string;
    client_state?: string;
    media_format?: { encoding?: string; sample_rate?: number };
  };
  media?: { payload?: string; track?: string };
  dtmf?: { digit?: string };
  mark?: { name?: string };
};

/**
 * Telnyx's media frame as the Twilio event the line object reads, or null. A stream that is not
 * μ-law 8 kHz starts with no key, so it is closed and the call goes on as after a stream.
 */
export async function fromTelnyxMedia(
  raw: string,
): Promise<TwilioEvent | null> {
  let frame: TelnyxFrame;
  try {
    frame = JSON.parse(raw) as TelnyxFrame;
  } catch {
    return null;
  }
  if (!frame || typeof frame !== "object") return null;
  switch (frame.event) {
    case "start": {
      const start = frame.start ?? {};
      const format = start.media_format ?? {};
      const state =
        format.encoding === "PCMU" && Number(format.sample_rate) === 8000
          ? decodeState(start.client_state)
          : {};
      return {
        event: "start",
        start: {
          callSid: await telnyxCallId(String(start.call_control_id ?? "")),
          streamSid: frame.stream_id || "telnyx",
          customParameters: { key: state.k ?? "", from: state.f ?? "" },
        },
      };
    }
    case "media":
      // Only the caller's side, as Twilio's default stream.
      if (frame.media?.track && frame.media.track !== "inbound") return null;
      return { event: "media", media: { payload: frame.media?.payload } };
    case "dtmf":
      return { event: "dtmf", dtmf: { digit: frame.dtmf?.digit } };
    case "mark":
      return { event: "mark", mark: { name: frame.mark?.name } };
    case "stop":
      return { event: "stop" };
    default:
      return null;
  }
}

/** A frame the line object wrote for Twilio's socket, as Telnyx's socket takes it. */
export function toTelnyxMedia(frame: string): string | null {
  const event = JSON.parse(frame) as TwilioEvent;
  switch (event.event) {
    case "media":
      return JSON.stringify({
        event: "media",
        media: { payload: event.media?.payload },
      });
    case "clear":
      return JSON.stringify({ event: "clear" });
    case "mark":
      return JSON.stringify({
        event: "mark",
        mark: { name: event.mark?.name },
      });
    default:
      return null;
  }
}

// ---- a line's Telnyx calls, in the line object's SQLite ------------------------------------------

type CallRow = {
  call: string;
  ccid: string;
  answered_at: number | null;
  after: string | null;
  next: string | null;
  ended: number;
  bye_at: number | null;
  at: number;
  /** When Telnyx says it ended, and why. */
  ended_at: number | null;
  cause: string | null;
  /** 1 once its own seconds were reported for charging (or found to be none). */
  charged: number;
  /** 1 once it was put through to the fallback; its forwarded leg's answer, end, and charge. */
  forwarded: number;
  leg_answered_at: number | null;
  leg_ended_at: number | null;
  leg_charged: number;
  /** How many times the hang-up after a last sentence was sent. */
  bye_tries: number;
};

/** Columns added after the table was first made (T1, T3), for an object made before them. */
const ADDED_COLUMNS: [string, string][] = [
  ["ended_at", "INTEGER"],
  ["cause", "TEXT"],
  ["charged", "INTEGER NOT NULL DEFAULT 0"],
  ["forwarded", "INTEGER NOT NULL DEFAULT 0"],
  ["leg_answered_at", "INTEGER"],
  ["leg_ended_at", "INTEGER"],
  ["leg_charged", "INTEGER NOT NULL DEFAULT 0"],
  ["bye_tries", "INTEGER NOT NULL DEFAULT 0"],
];

/** What a webhook's handling reports to the line object: a call's end, for Twilio's `/status`. */
export type Ended = { status: string; duration: number };

/** Twilio's CallStatus for a Telnyx call that ended. */
export function endedStatus(answered: boolean, cause: string | undefined) {
  if (answered) return "completed";
  switch (cause) {
    case "user_busy":
    case "call_rejected":
      return "busy";
    case "timeout":
    case "no_answer":
      return "no-answer";
    case "originator_cancel":
      return "canceled";
    default:
      return "failed";
  }
}

export class TelnyxCalls {
  /** Webhooks being handled now: a copy that arrives meanwhile is dropped (T1 d). */
  private busy = new Set<string>();

  constructor(
    private sql: SqlStorage,
    private env: Env,
    private platform: Platform,
  ) {
    // A Telnyx call by its `CA…` id; what follows its stream (as TwiML would), what to do once
    // answered, when it was answered, and the latest moment a sentence before a hang-up may run.
    sql.exec(
      "CREATE TABLE IF NOT EXISTS telnyx_calls (call TEXT PRIMARY KEY, ccid TEXT NOT NULL UNIQUE, answered_at INTEGER, after TEXT, next TEXT, ended INTEGER NOT NULL DEFAULT 0, bye_at INTEGER, at INTEGER NOT NULL)",
    );
    // Its end, its charge, and its forwarded leg (one per call, as Twilio's <Dial>): see CallRow.
    const columns = sql
      .exec<{ name: string }>("PRAGMA table_info(telnyx_calls)")
      .toArray()
      .map((row) => row.name);
    for (const [name, type] of ADDED_COLUMNS)
      if (!columns.includes(name))
        sql.exec(`ALTER TABLE telnyx_calls ADD COLUMN ${name} ${type}`);
    // Webhooks already taken: Telnyx sends one again when it is not sure it arrived.
    sql.exec(
      "CREATE TABLE IF NOT EXISTS telnyx_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    // An outgoing call's answer and end that came before dial() stored the call (T1 c).
    sql.exec(
      "CREATE TABLE IF NOT EXISTS telnyx_early (ccid TEXT PRIMARY KEY, answered_at INTEGER, ended_at INTEGER, cause TEXT, at INTEGER NOT NULL)",
    );
  }

  private row(callId: string): CallRow | undefined {
    return this.sql
      .exec<CallRow>("SELECT * FROM telnyx_calls WHERE call = ?", callId)
      .toArray()[0];
  }

  has(callId: string): boolean {
    return Boolean(this.row(callId));
  }

  /**
   * True the first time a webhook is seen, and marks it as being handled; a repeat, or a copy that
   * arrives while the first is still being handled, is dropped. It counts as handled for good only
   * through `handled`, once its handling has finished (T1 d); `release` lets a retry in otherwise.
   */
  firstTime(eventId: string): boolean {
    const now = Date.now();
    this.sql.exec("DELETE FROM telnyx_events WHERE at < ?", now - DAY_MS);
    if (
      this.busy.has(eventId) ||
      this.sql
        .exec("SELECT id FROM telnyx_events WHERE id = ?", eventId)
        .toArray().length > 0
    )
      return false;
    this.busy.add(eventId);
    return true;
  }

  /** The webhook's handling has finished: a repeat of it is dropped from now on. */
  handled(eventId: string) {
    this.sql.exec(
      "INSERT OR IGNORE INTO telnyx_events (id, at) VALUES (?, ?)",
      eventId,
      Date.now(),
    );
  }

  release(eventId: string) {
    this.busy.delete(eventId);
  }

  remember(callId: string, ccid: string) {
    const now = Date.now();
    this.sql.exec("DELETE FROM telnyx_calls WHERE at < ?", now - DAY_MS);
    this.sql.exec(
      "INSERT OR IGNORE INTO telnyx_calls (call, ccid, at) VALUES (?, ?, ?)",
      callId,
      ccid,
      now,
    );
  }

  /**
   * The relay answered an incoming call, or an outgoing call's stream started with its verified
   * one-time key (T1 a): it counts from now until Telnyx's call.answered gives the exact time, so a
   * lost webhook never leaves answered minutes unpaid.
   */
  answering(callId: string) {
    this.sql.exec(
      "UPDATE telnyx_calls SET answered_at = COALESCE(answered_at, ?) WHERE call = ? AND ended = 0",
      Date.now(),
      callId,
    );
  }

  /**
   * Telnyx says the call was answered. On a live call, what was waiting for that runs now (`next`).
   * On a call that already ended unanswered, it is charged now (`late`, T1 b): once.
   */
  answered(
    callId: string,
    at: number,
  ): { next: string | null; late: Ended | null } {
    const row = this.row(callId);
    if (!row) return { next: null, late: null };
    if (row.ended) {
      if (row.charged || row.ended_at === null)
        return { next: null, late: null };
      this.sql.exec(
        "UPDATE telnyx_calls SET answered_at = ?, charged = 1 WHERE call = ?",
        at,
        callId,
      );
      const duration = Math.max(0, Math.round((row.ended_at - at) / 1000));
      return {
        next: null,
        late: duration > 0 ? { status: "completed", duration } : null,
      };
    }
    this.sql.exec(
      "UPDATE telnyx_calls SET answered_at = ?, next = NULL WHERE call = ?",
      at,
      callId,
    );
    return { next: row.next, late: null };
  }

  /** The call ended: Twilio's status and duration for it. Null when unknown or already ended. */
  ended(callId: string, at: number, cause: string | undefined): Ended | null {
    const row = this.row(callId);
    if (!row || row.ended) return null;
    const answered = row.answered_at !== null;
    this.sql.exec(
      "UPDATE telnyx_calls SET ended = 1, ended_at = ?, cause = ?, charged = ?, after = NULL, next = NULL, bye_at = NULL WHERE call = ?",
      at,
      cause ?? null,
      answered ? 1 : 0,
      callId,
    );
    return {
      status: endedStatus(answered, cause),
      duration: answered
        ? Math.max(0, Math.round((at - (row.answered_at ?? at)) / 1000))
        : 0,
    };
  }

  /**
   * A webhook for a call this line does not have yet: an outgoing call's answer or end that came
   * while dial() still waited for Telnyx (T1 c). Kept by call_control_id for dial() to apply.
   */
  early(ccid: string, type: string, at: number, cause: string | undefined) {
    const now = Date.now();
    this.sql.exec("DELETE FROM telnyx_early WHERE at < ?", now - EARLY_MS);
    if (type === "call.answered")
      this.sql.exec(
        "INSERT INTO telnyx_early (ccid, answered_at, at) VALUES (?, ?, ?) ON CONFLICT (ccid) DO UPDATE SET answered_at = COALESCE(answered_at, excluded.answered_at)",
        ccid,
        at,
        now,
      );
    else if (type === "call.hangup")
      this.sql.exec(
        "INSERT INTO telnyx_early (ccid, ended_at, cause, at) VALUES (?, ?, ?, ?) ON CONFLICT (ccid) DO UPDATE SET ended_at = COALESCE(ended_at, excluded.ended_at), cause = COALESCE(cause, excluded.cause)",
        ccid,
        at,
        cause ?? null,
        now,
      );
  }

  /** An end that came before the call was stored, now applied to it (once): as `ended`. */
  endedEarly(callId: string): Ended | null {
    const row = this.row(callId);
    if (!row) return null;
    const [early] = this.sql
      .exec<{ ended_at: number | null; cause: string | null }>(
        "SELECT ended_at, cause FROM telnyx_early WHERE ccid = ?",
        row.ccid,
      )
      .toArray();
    this.sql.exec("DELETE FROM telnyx_early WHERE ccid = ?", row.ccid);
    if (early?.ended_at == null) return null;
    return this.ended(callId, early.ended_at, early.cause ?? undefined);
  }

  /** What follows the stream, once (a hang-up, or the fallback for a line nobody pays for). */
  takeAfter(callId: string): string | null {
    const row = this.row(callId);
    if (!row || row.ended || !row.after) return null;
    this.sql.exec(
      "UPDATE telnyx_calls SET after = NULL WHERE call = ?",
      callId,
    );
    return row.after;
  }

  /** Whether the call was put through to the fallback (so its call.bridged is the leg's answer). */
  forwarded(callId: string): boolean {
    return Boolean(this.row(callId)?.forwarded);
  }

  /**
   * The forwarded leg of `parent` was answered at `at`: its call.answered, or call.bridged on either
   * leg (T1 a); the earliest counts. If the leg already ended uncharged, its seconds to charge now
   * (T1 b); otherwise 0.
   */
  legAnswered(parent: string, at: number): number {
    const row = this.row(parent);
    if (!row || row.leg_charged) return 0;
    const answeredAt =
      row.leg_answered_at === null ? at : Math.min(row.leg_answered_at, at);
    this.sql.exec(
      "UPDATE telnyx_calls SET leg_answered_at = ? WHERE call = ?",
      answeredAt,
      parent,
    );
    if (row.leg_ended_at === null) return 0;
    this.sql.exec(
      "UPDATE telnyx_calls SET leg_charged = 1 WHERE call = ?",
      parent,
    );
    return Math.max(0, Math.round((row.leg_ended_at - answeredAt) / 1000));
  }

  /**
   * The forwarded leg of `parent` ended: its answered seconds to charge (0 if no answer of it has
   * come yet, or it was charged), or null when its end was already taken.
   */
  legEnded(parent: string, at: number): number | null {
    const row = this.row(parent);
    if (!row || row.leg_ended_at !== null) return null;
    const answered = row.leg_answered_at !== null && !row.leg_charged;
    this.sql.exec(
      "UPDATE telnyx_calls SET leg_ended_at = ?, leg_charged = ? WHERE call = ?",
      at,
      answered ? 1 : row.leg_charged,
      parent,
    );
    return answered
      ? Math.max(0, Math.round((at - (row.leg_answered_at ?? at)) / 1000))
      : 0;
  }

  /** The earliest hang-up due after a last sentence, for the line object's alarm. */
  nextBye(): number | null {
    const [row] = this.sql
      .exec<{ at: number | null }>(
        "SELECT MIN(bye_at) AS at FROM telnyx_calls WHERE bye_at IS NOT NULL AND ended = 0",
      )
      .toArray();
    return row?.at ?? null;
  }

  /**
   * Hangs up every call whose last sentence has had its time, whether or not Telnyx said it ended,
   * and again every `retryMs` until Telnyx's call.hangup comes (T3): a hang-up Telnyx took may still
   * not have ended the call, and one it did not take is not lost.
   */
  async hangUpDue(now: number, retryMs: number) {
    const due = this.sql
      .exec<CallRow>(
        "SELECT * FROM telnyx_calls WHERE bye_at IS NOT NULL AND bye_at <= ? AND ended = 0",
        now,
      )
      .toArray();
    for (const row of due) {
      const last = row.bye_tries + 1 >= BYE_TRIES;
      this.sql.exec(
        "UPDATE telnyx_calls SET bye_at = ?, bye_tries = bye_tries + 1 WHERE call = ?",
        last ? null : now + retryMs,
        row.call,
      );
      const ok = await telnyxCommand(
        this.platform,
        this.env,
        row.ccid,
        "hangup",
      );
      if (last)
        this.platform.log(
          `call ${row.call}: Telnyx never reported the end after ${BYE_TRIES} hang-ups (last ${ok ? "taken" : "REFUSED"})`,
        );
    }
  }

  /**
   * A call to a number that is no line here, kept by the sorry object (T3): once answered, the Greek
   * sorry, and the same hang-up backstop as the time-up sentence, until Telnyx says it ended.
   */
  async sorry(event: TelnyxEvent, byeMs: number) {
    const ccid = String(event.payload?.call_control_id ?? "");
    if (!ccid) return;
    const callId = await telnyxCallId(ccid);
    if (event.type === "call.hangup") {
      this.ended(callId, event.at, event.payload.hangup_cause);
      return;
    }
    if (event.type !== "call.answered" || this.has(callId)) return;
    this.remember(callId, ccid);
    this.sql.exec(
      "UPDATE telnyx_calls SET answered_at = ?, bye_at = ? WHERE call = ?",
      event.at,
      Date.now() + byeMs,
      callId,
    );
    const sorry = readTwiml(SORRY);
    await telnyxCommand(this.platform, this.env, ccid, "speak", {
      payload: sorry.kind === "say" ? sorry.text : "",
      voice: TELNYX_VOICE,
      client_state: encodeState({ s: 1, bye: 1 }),
    });
  }

  /**
   * Does what the line object's TwiML asks, on a Telnyx call. `phase`: "initial" answers the webhook
   * of a new call; "answered" runs what waited for the answer; "redirect" changes a live call (the
   * stream stops first, as Twilio's redirect ends <Connect>). `byeMs`: how long a last sentence may
   * run before the call is hung up regardless.
   */
  async apply(
    callId: string,
    document: string,
    line: { name: string; number: string },
    phase: "initial" | "answered" | "redirect",
    byeMs: number,
  ): Promise<boolean> {
    const row = this.row(callId);
    if (!row || row.ended) return false;
    const step = readTwiml(document);
    const run = (action: string, body: Record<string, unknown> = {}) =>
      telnyxCommand(this.platform, this.env, row.ccid, action, body);
    // New TwiML replaces what was to follow the stream.
    this.sql.exec(
      "UPDATE telnyx_calls SET after = NULL, next = NULL WHERE call = ?",
      callId,
    );
    const state = encodeState({ l: line.name });
    if (step.kind === "reject")
      return phase === "initial"
        ? run("reject", { cause: "USER_BUSY" })
        : run("hangup");
    if (step.kind === "hangup") return run("hangup");
    if (step.kind === "stream") {
      if (phase !== "initial") return run("hangup");
      const host = new URL(this.env.PUBLIC_BASE_URL).host;
      this.sql.exec(
        "UPDATE telnyx_calls SET after = ? WHERE call = ?",
        step.after || "<Hangup/>",
        callId,
      );
      const ok = await run("answer", {
        ...streamParams(`wss://${host}/telnyx/media/${line.name}`),
        client_state: encodeState({ l: line.name, k: step.key, f: step.from }),
      });
      if (ok) this.answering(callId);
      return ok;
    }
    if (phase === "initial") {
      // Telnyx speaks and puts through only an answered call: this waits for call.answered.
      this.sql.exec(
        "UPDATE telnyx_calls SET next = ? WHERE call = ?",
        document,
        callId,
      );
      const ok = await run("answer", { client_state: state });
      if (ok) this.answering(callId);
      return ok;
    }
    if (phase === "redirect") await run("streaming_stop");
    if (step.kind === "say") {
      if (step.hangup)
        this.sql.exec(
          "UPDATE telnyx_calls SET bye_at = ? WHERE call = ?",
          Date.now() + byeMs,
          callId,
        );
      return run("speak", {
        payload: step.text,
        voice: TELNYX_VOICE,
        client_state: encodeState(
          step.hangup ? { l: line.name, bye: 1 } : { l: line.name },
        ),
      });
    }
    // Put through to the line's own fallback, showing the line's own number (Telnyx takes a number
    // on the account; the relay keeps no caller's number to show instead).
    this.sql.exec(
      "UPDATE telnyx_calls SET forwarded = 1 WHERE call = ?",
      callId,
    );
    return run("transfer", {
      to: step.to,
      from: line.number,
      timeout_secs: FORWARD_RING_SECONDS,
      client_state: state,
      target_leg_client_state: encodeState({ l: line.name, fwd: callId }),
    });
  }

  /**
   * Places an outgoing call through Telnyx from the line's own number; its `CA…` id, or "" when
   * Telnyx did not take it. One call per request id (Telnyx ignores a repeated command_id too).
   */
  async dial(call: {
    line: string;
    from: string;
    to: string;
    streamUrl: string;
    key: string;
    requestId: string;
    ringSeconds: number;
    maxSeconds: number;
  }): Promise<string> {
    const response = await telnyxFetch(
      this.platform,
      this.env,
      `${TELNYX_API}/calls`,
      {
        connection_id: this.env.TELNYX_CONNECTION_ID?.trim(),
        to: call.to,
        from: call.from,
        timeout_secs: call.ringSeconds,
        time_limit_secs: call.maxSeconds,
        ...streamParams(call.streamUrl),
        client_state: encodeState({ l: call.line, k: call.key }),
        command_id: call.requestId,
      },
    );
    const ccid = response?.ok
      ? (
          (await response.json().catch(() => null)) as {
            data?: { call_control_id?: unknown };
          } | null
        )?.data?.call_control_id
      : undefined;
    if (typeof ccid !== "string" || !ccid || ccid.length > 256) return "";
    const callId = await telnyxCallId(ccid);
    this.remember(callId, ccid);
    // As Twilio's <Hangup/> after <Connect>: an outgoing call ends with its stream.
    this.sql.exec(
      "UPDATE telnyx_calls SET after = '<Hangup/>' WHERE call = ?",
      callId,
    );
    // Telnyx's answer may have come while this waited (T1 c): it is the call's answer time. An end
    // that came too is applied by the line object (`endedEarly`), once the call is its own.
    const [early] = this.sql
      .exec<{ answered_at: number | null }>(
        "SELECT answered_at FROM telnyx_early WHERE ccid = ?",
        ccid,
      )
      .toArray();
    if (early?.answered_at != null)
      this.sql.exec(
        "UPDATE telnyx_calls SET answered_at = ? WHERE call = ?",
        early.answered_at,
        callId,
      );
    return callId;
  }
}

/** A number that is no Telnyx line here: answered, then the Greek sorry once Telnyx says so. */
export function sorryState(): string {
  return encodeState({ s: 1 });
}
