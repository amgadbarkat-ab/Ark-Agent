/**
 * Plivo on the Workers phone relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not limited to Twilio).
 * What is Plivo's own and needs no storage: its signature (X-Plivo-Signature-V3), its XML, its audio
 * stream's messages turned into and out of what the install already gets for a Twilio call, its REST
 * calls, and the call ids the install and blackark.uk see. All by WebCrypto, no SDK.
 *
 * Read from Plivo's public documentation (signature validation, the Calls API, Call Routing XML,
 * Audio Streaming) on 16 Dec 2026, and its SDKs' published `validate_v3_signature`. Not yet tried on
 * a real Plivo call.
 */
import { type DeskMessage, E164, type TwilioEvent, xml } from "../core";

export const PLIVO_API = "https://api.plivo.com/v1/Account";
/** A Plivo account's auth id: MA… for a main account, SA… for a subaccount. */
export const PLIVO_AUTH_ID = /^[MS]A[A-Z0-9]{18}$/;
export const PLIVO_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const encoder = new TextEncoder();

function base64(bytes: ArrayBuffer): string {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text);
}

/**
 * The call id the install and blackark.uk see for a Plivo call: `CA` and 32 hex, the form
 * blackark.uk's charge takes. Made from Plivo's call (or request) UUID by SHA-256 with a "plivo:"
 * prefix, so the same call always has the same id, and it is never the UUID's own hex. Empty for
 * anything that is not a UUID.
 */
export async function plivoCallId(uuid: string): Promise<string> {
  if (!PLIVO_UUID.test(uuid)) return "";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`plivo:${uuid.toLowerCase()}`),
  );
  return `CA${[...new Uint8Array(digest)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * The request UUID of an outgoing call, in whichever field Plivo sends it: `RequestUUID` (its Call
 * API's callbacks) or `ALegRequestUUID` (its XML reference). Security Engineer, P4.
 */
export function plivoRequestOf(form: Record<string, string>): string {
  return form.RequestUUID || form.ALegRequestUUID || "";
}

/** The header that carries Plivo's signature nonce from the Worker to the line's object (P2). */
export const PLIVO_NONCE_HEADER = "x-plivo-nonce";

/** Plivo writes numbers with or without `+`; the relay holds them as E.164. Empty otherwise. */
export function plivoNumber(value: string | undefined): string {
  const digits = (value ?? "").trim().replace(/^\+/, "");
  return /^[1-9]\d{6,14}$/.test(digits) && E164.test(`+${digits}`)
    ? `+${digits}`
    : "";
}

// ---- the signature ---------------------------------------------------------------------------

/**
 * What Plivo signs (V3): the URL it called, then, for a POST with fields, "?" and each field sorted
 * by name (case-sensitive) as name+value. The nonce is added after a ".". A stream's WebSocket is
 * signed as its URL alone. The relay's URLs carry no query string.
 */
export function plivoSignatureBase(
  url: string,
  params: Record<string, string>,
): string {
  const names = Object.keys(params).sort();
  if (names.length === 0) return url;
  return `${url}?${names.map((name) => name + params[name]).join("")}`;
}

/** Compares in time that depends only on the length. */
function same(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++)
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/**
 * Whether `header` (X-Plivo-Signature-V3: one signature, or several separated by commas while two
 * auth tokens are active) holds Base64 HMAC-SHA256, keyed by the auth token, of what Plivo signs and
 * the nonce. No token, no nonce or no signature: false.
 */
export async function verifyPlivoSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  nonce: string,
  header: string,
): Promise<boolean> {
  if (!authToken || !nonce || !header) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authToken),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = base64(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${plivoSignatureBase(url, params)}.${nonce}`),
    ),
  );
  let found = false;
  for (const signature of header.split(","))
    if (same(signature.trim(), expected)) found = true;
  return found;
}

// ---- Plivo XML -------------------------------------------------------------------------------

export function plivoXmlText(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

export function plivoXml(body: string): Response {
  return new Response(plivoXmlText(body), {
    headers: { "content-type": "text/xml; charset=utf-8" },
  });
}

/** Not answered: the balance cannot pay a first minute. Plivo does not bill a rejected call. */
export const PLIVO_BUSY = '<Hangup reason="busy"/>';

/**
 * The Greek sentences callers hear on Twilio. Plivo's <Speak> has no Greek (its supported languages,
 * 16 Dec 2026), so they are played from recordings BlackArk hosts (`PLIVO_AUDIO_URL`/<name>.mp3).
 * With none set: a call that is no line here is rejected unanswered (so not billed), and a call whose
 * time is up just ends.
 */
export type PlivoSentence = "sorry" | "time-up" | "out-time-up";

export function plivoSay(
  sentence: PlivoSentence,
  audioUrl: string | undefined,
): string {
  const base = (audioUrl ?? "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[^\s"<>]+$/.test(base))
    return `<Play>${xml(`${base}/${sentence}.mp3`)}</Play><Hangup/>`;
  return sentence === "sorry" ? '<Hangup reason="rejected"/>' : "<Hangup/>";
}

/**
 * The time-up, which must never outlast the paid minute (Security Engineer, P1): Plivo's
 * `<Hangup schedule="N"/>` ends the call N seconds on while the `<Play>` after it runs, whatever the
 * recording's length. N is a whole second short of the minute's end; with no whole second to spare,
 * or no recording, the call just ends.
 */
export function plivoTimeUp(
  sentence: "time-up" | "out-time-up",
  audioUrl: string | undefined,
  msLeft: number,
): string {
  const seconds = Math.floor(msLeft / 1000) - 1;
  const said = plivoSay(sentence, audioUrl);
  if (seconds < 1 || !said.startsWith("<Play>")) return "<Hangup/>";
  return `<Hangup schedule="${seconds}"/>${said}`;
}

/**
 * The call's audio to the relay and back: bidirectional, μ-law 8 kHz (what a Twilio stream carries),
 * and the call goes on to what follows only once the stream ends. Plivo allows only letters and
 * digits in the extra headers, so the one-time key is hex and the caller's number its digits.
 */
export function plivoStream(
  streamUrl: string,
  key: string,
  from: string,
): string {
  const digits = E164.test(from) ? from.slice(1) : "";
  return `<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000" extraHeaders="key=${xml(key)};from=${digits}">${xml(streamUrl)}</Stream>`;
}

/**
 * Puts the caller through to the line's fallback. `callbackUrl`, when billed, is where Plivo reports
 * the forwarded leg's seconds as it ends. Without a fallback: the sorry.
 */
export function plivoHandOver(
  fallback: string | undefined,
  callbackUrl: string | undefined,
  audioUrl: string | undefined,
): string {
  if (!fallback || !E164.test(fallback)) return plivoSay("sorry", audioUrl);
  const number = `<Number>${xml(fallback)}</Number>`;
  return callbackUrl
    ? `<Dial callbackUrl="${xml(callbackUrl)}" callbackMethod="POST">${number}</Dial>`
    : `<Dial>${number}</Dial>`;
}

/** A random key of hex digits, for Plivo's extra headers. */
export function plivoKey(bytes = 24): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The call states a Plivo hang-up gives, as the install and the relay know them from Twilio. */
export function plivoStatus(status: string | undefined): string {
  switch (status) {
    case "timeout":
      return "no-answer";
    case "cancel":
      return "canceled";
    default:
      return status ?? "";
  }
}

// ---- the audio stream ------------------------------------------------------------------------

/** Plivo's `key=value;key=value` extra headers (also with commas, or an `X-PH-` prefix). */
function extraHeaders(text: unknown): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof text !== "string") return headers;
  for (const pair of text.split(/[;,]/)) {
    const at = pair.indexOf("=");
    if (at < 1) continue;
    const name = pair
      .slice(0, at)
      .trim()
      .replace(/^x-ph-/i, "")
      .toLowerCase();
    headers[name] = pair.slice(at + 1).trim();
  }
  return headers;
}

/**
 * A message from Plivo's stream, as the Twilio event the line already handles: `start` with the key
 * and the caller's number as parameters (`callSid` is still Plivo's call UUID), `media`, `dtmf`,
 * `playedStream` as a mark, `stop`. Anything else: null.
 */
export function plivoEvent(raw: string): TwilioEvent | null {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!event || typeof event !== "object") return null;
  switch (event.event) {
    case "start": {
      const start = (event.start ?? {}) as Record<string, unknown>;
      const headers = extraHeaders(event.extra_headers);
      const digits = headers.from ?? "";
      return {
        event: "start",
        start: {
          callSid: typeof start.callId === "string" ? start.callId : "",
          streamSid: typeof start.streamId === "string" ? start.streamId : "",
          customParameters: {
            key: headers.key ?? "",
            from: /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : "",
          },
        },
      };
    }
    case "media": {
      const media = (event.media ?? {}) as Record<string, unknown>;
      return {
        event: "media",
        media: {
          payload: typeof media.payload === "string" ? media.payload : "",
        },
      };
    }
    case "dtmf": {
      const dtmf = (event.dtmf ?? {}) as Record<string, unknown>;
      return {
        event: "dtmf",
        dtmf: { digit: typeof dtmf.digit === "string" ? dtmf.digit : "" },
      };
    }
    case "playedStream":
      return {
        event: "mark",
        mark: { name: typeof event.name === "string" ? event.name : "" },
      };
    case "stop":
      return { event: "stop" };
    default:
      return null;
  }
}

/** The frame for Plivo's stream a desk message turns into, or null (none, or not allowed). */
export function deskToPlivo(
  message: DeskMessage,
  streamId: string | undefined,
  maxAudio: number,
): string | null {
  if (!streamId) return null;
  switch (message.type) {
    case "media":
      return typeof message.payload === "string" &&
        message.payload.length <= maxAudio
        ? JSON.stringify({
            event: "playAudio",
            media: {
              contentType: "audio/x-mulaw",
              sampleRate: 8000,
              payload: message.payload,
            },
          })
        : null;
    case "clear":
      return JSON.stringify({ event: "clearAudio", streamId });
    case "mark":
      return typeof message.name === "string" && message.name.length <= 64
        ? JSON.stringify({ event: "checkpoint", streamId, name: message.name })
        : null;
    default:
      return null;
  }
}

// ---- Plivo's REST API ------------------------------------------------------------------------

function auth(authId: string, authToken: string) {
  return `Basic ${btoa(`${authId}:${authToken}`)}`;
}

function account(authId: string) {
  return `${PLIVO_API}/${encodeURIComponent(authId)}`;
}

/*
 * Every request below carries the auth token, so none follows a redirect (Security Engineer, P5):
 * `redirect: "manual"` hands back the 3xx itself, which is not `ok`, so the relay counts it a failure.
 */

/** Tells Plivo to fetch the call's next XML from `nextUrl` (a hand-over or the time-up). */
export function plivoTransferRequest(
  authId: string,
  authToken: string,
  callUuid: string,
  nextUrl: string,
): { url: string; init: RequestInit } | null {
  if (!PLIVO_UUID.test(callUuid)) return null;
  return {
    url: `${account(authId)}/Call/${callUuid}/`,
    init: {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: auth(authId, authToken),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        legs: "aleg",
        aleg_url: nextUrl,
        aleg_method: "POST",
      }),
    },
  };
}

/** Hangs up a live call, or cancels an outgoing call Plivo has not connected (`request`). */
export function plivoHangupRequest(
  authId: string,
  authToken: string,
  uuid: string,
  request = false,
): { url: string; init: RequestInit } | null {
  if (!PLIVO_UUID.test(uuid)) return null;
  return {
    url: `${account(authId)}/${request ? "Request" : "Call"}/${uuid}/`,
    init: {
      method: "DELETE",
      redirect: "manual",
      headers: { authorization: auth(authId, authToken) },
    },
  };
}

/** Plivo's Call API placing an outgoing call from the line's own number (v0.1.72's limits). */
export function plivoDialRequest(
  authId: string,
  authToken: string,
  call: {
    from: string;
    to: string;
    answerUrl: string;
    hangupUrl: string;
    ringSeconds: number;
    maxSeconds: number;
  },
): { url: string; init: RequestInit } {
  return {
    url: `${account(authId)}/Call/`,
    init: {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: auth(authId, authToken),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: call.from.replace(/^\+/, ""),
        to: call.to.replace(/^\+/, ""),
        answer_url: call.answerUrl,
        answer_method: "POST",
        hangup_url: call.hangupUrl,
        hangup_method: "POST",
        ring_timeout: call.ringSeconds,
        time_limit: call.maxSeconds,
      }),
    },
  };
}
