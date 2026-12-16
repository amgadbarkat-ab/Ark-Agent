/**
 * Vonage's Voice API for the Workers phone relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not tied
 * to Twilio). What is Vonage's own: its signed webhooks, its call ids, its numbers, the NCCO a call
 * runs, and its REST calls. The rules (balance, limits, who may call) stay the line object's, the
 * same as for Twilio. Built from Vonage's public documentation only; NOT yet tried on a real call.
 *
 * - Webhooks: `Authorization: Bearer <JWT>`, HS256 with the account's signature secret, claims
 *   `iat`, `jti`, `iss` ("Vonage"), `payload_hash` (SHA-256 of the body), `api_key`, `application_id`.
 * - The REST API: a JWT the relay signs RS256 with the Vonage application's private key (WebCrypto).
 */
import { type Line, MAX_CALL_MS } from "../core";
import type { Env } from "./types";

export const VONAGE_API = "https://api.nexmo.com";
/**
 * The only other hosts the relay's credentials may go to: a Vonage region, as an answer webhook's
 * `region_url` names it (e.g. `https://api-eu-1.vonage.com`). Anything else falls back to VONAGE_API.
 */
const REGION_URL = /^https:\/\/api-[a-z0-9-]+\.vonage\.com$/;
/** Vonage's API base for a call, from its `region_url`: that region only if it is Vonage's own. */
export function vonageApiBase(regionUrl: unknown): string {
  return typeof regionUrl === "string" && REGION_URL.test(regionUrl)
    ? regionUrl
    : VONAGE_API;
}
/**
 * The longest a call's media socket may run: the NCCO `connect` action's `limit` (Vonage's default
 * and maximum is 7200 s), never longer than the relay's longest call.
 */
export const VONAGE_CONNECT_LIMIT_S = Math.min(7200, MAX_CALL_MS / 1000);

/** What the relay asks Vonage's media socket for: telephone audio, as the install gets it. */
export const VONAGE_CONTENT_TYPE = "audio/l16;rate=8000";
/** A webhook's token older than this, or this far ahead, is refused (no `exp` is documented). */
export const VONAGE_SKEW_S = 300;
/**
 * A webhook token's `jti` is remembered this long and a repeat refused: the whole window in which its
 * `iat` is taken (5 minutes either side), so a token can never be used twice.
 */
export const VONAGE_JTI_MS = 2 * VONAGE_SKEW_S * 1000;
const MAX_BODY = 16 * 1024;

export type Ncco = Record<string, unknown>[];

export type VonageConfig = {
  apiKey: string;
  applicationId: string;
  signatureSecret: string;
  privateKey: string;
};

/** Vonage's settings, when every one is set; otherwise its routes stay closed. */
export function vonageConfig(env: Env): VonageConfig | null {
  const apiKey = env.VONAGE_API_KEY?.trim() ?? "";
  const applicationId = env.VONAGE_APPLICATION_ID?.trim() ?? "";
  const signatureSecret = env.VONAGE_SIGNATURE_SECRET?.trim() ?? "";
  const privateKey = env.VONAGE_PRIVATE_KEY?.trim() ?? "";
  if (!apiKey || !applicationId || !signatureSecret || !privateKey) return null;
  return { apiKey, applicationId, signatureSecret, privateKey };
}

// ---- encoding ------------------------------------------------------------------------------------

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function json(bytes: Uint8Array | null): Record<string, unknown> | null {
  if (!bytes) return null;
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// ---- signed webhooks -----------------------------------------------------------------------------

/**
 * The claims of a webhook Vonage signed for this account and application, over exactly this body;
 * null for anything else. Only HS256 is taken (never `none`, never a public-key algorithm), the
 * signature is checked in constant time by WebCrypto, `iat` must be within 5 minutes, an `exp`
 * must not have passed, `payload_hash` must be the body's SHA-256, and a `jti` must be there (the
 * line object refuses one it has seen: `VONAGE_JTI_MS`).
 */
export async function verifyVonageWebhook(
  authorization: string | null,
  body: string,
  config: Pick<VonageConfig, "apiKey" | "applicationId" | "signatureSecret">,
  now = Date.now(),
): Promise<Record<string, unknown> | null> {
  if (!authorization?.startsWith("Bearer ") || body.length > MAX_BODY)
    return null;
  const parts = authorization.slice(7).trim().split(".");
  if (parts.length !== 3) return null;
  const [head, payload, mac] = parts as [string, string, string];
  const header = json(fromBase64url(head));
  if (header?.alg !== "HS256") return null;
  const signature = fromBase64url(mac);
  if (signature?.length !== 32) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(config.signatureSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(`${head}.${payload}`),
  );
  if (!ok) return null;
  const claims = json(fromBase64url(payload));
  if (!claims) return null;
  const seconds = Math.floor(now / 1000);
  const iat = claims.iat;
  if (
    claims.iss !== "Vonage" ||
    claims.api_key !== config.apiKey ||
    claims.application_id !== config.applicationId ||
    typeof iat !== "number" ||
    iat < seconds - VONAGE_SKEW_S ||
    iat > seconds + VONAGE_SKEW_S ||
    (claims.exp !== undefined &&
      (typeof claims.exp !== "number" || claims.exp <= seconds)) ||
    typeof claims.jti !== "string" ||
    claims.jti.length === 0 ||
    claims.jti.length > 128 ||
    typeof claims.payload_hash !== "string" ||
    claims.payload_hash.toLowerCase() !== (await sha256Hex(body))
  )
    return null;
  return claims;
}

// ---- ids and numbers -----------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The relay's id for a Vonage call: `CA` + the first 32 hex of SHA-256("vonage:" + uuid), the shape
 * blackark.uk's charges and the install take. Stable for a uuid; the prefix keeps it apart from the
 * uuid's own hex. Empty for anything that is not a uuid.
 */
export async function callIdOfUuid(uuid: string): Promise<string> {
  const lower = String(uuid ?? "").toLowerCase();
  if (!UUID.test(lower)) return "";
  return `CA${(await sha256Hex(`vonage:${lower}`)).slice(0, 32)}`;
}

export function isVonageUuid(uuid: unknown): uuid is string {
  return typeof uuid === "string" && UUID.test(uuid.toLowerCase());
}

/** A number as Vonage writes it (E.164 without the +), read as E.164; empty for anything else. */
export function e164OfVonage(number: unknown): string {
  const text = typeof number === "string" ? number.trim() : "";
  const match = /^\+?([1-9]\d{6,14})$/.exec(text);
  return match ? `+${match[1]}` : "";
}

/** An E.164 number as Vonage takes it: without the +. */
export const vonageDigits = (e164: string) => e164.replace(/^\+/, "");

// ---- the NCCO a call runs ------------------------------------------------------------------------

/** The Greek sentence a TwiML `<Say>` holds, for Vonage's `talk`. */
export function sayOf(twiml: string): string {
  const said = /<Say language="el-GR">([^<]*)<\/Say>/.exec(twiml)?.[1] ?? "";
  return said
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export const talk = (text: string) => ({
  action: "talk",
  text,
  language: "el-GR",
});

/**
 * The install's media socket for a call: the one-time key and the caller go in its headers. `limit`
 * ends it at Vonage after that many seconds whatever the relay does (an outgoing call's: its own).
 */
export function websocketConnect(
  uri: string,
  headers: Record<string, string>,
  limit = VONAGE_CONNECT_LIMIT_S,
) {
  return {
    action: "connect",
    limit: Math.min(limit, VONAGE_CONNECT_LIMIT_S),
    endpoint: [
      { type: "websocket", uri, "content-type": VONAGE_CONTENT_TYPE, headers },
    ],
  };
}

/**
 * Puts the call through to the line's fallback, shown as the line's own number (Vonage takes only
 * its own numbers as the caller shown). `eventUrl`, when billed, is where the leg reports its end.
 */
export function forwardNcco(
  line: Line,
  sorry: string,
  eventUrl?: string,
): Ncco {
  if (!line.fallback || !e164OfVonage(line.fallback)) return [talk(sorry)];
  return [
    {
      action: "connect",
      from: vonageDigits(line.number),
      ...(eventUrl ? { eventUrl: [eventUrl] } : {}),
      endpoint: [{ type: "phone", number: vonageDigits(line.fallback) }],
    },
  ];
}

/**
 * The forwarded leg's own event route: `/vonage/dialed/<key>`, a one-time key the relay made for that
 * call's hand-over. A leg Vonage moves into another conversation still reports here, so the relay
 * ties it to its call by what it chose itself, not by Vonage's conversation (Security Engineer, H1).
 */
export const DIALED_PATH = /^\/vonage\/dialed\/([A-Za-z0-9_-]{32})$/;

/** Whether Vonage took a request: a 2xx only; a redirect (never followed) or anything else is not. */
export function vonageAccepted(response: Response | null): boolean {
  return Boolean(response && response.status >= 200 && response.status < 300);
}

export function nccoResponse(ncco: Ncco): Response {
  return Response.json(ncco);
}

/** Vonage's call statuses, as the relay's rules (and the install) know them from Twilio. */
export function twilioStatusOf(status: unknown): string {
  switch (status) {
    case "unanswered":
    case "timeout":
      return "no-answer";
    case "cancelled":
      return "canceled";
    case "rejected":
      return "failed";
    default:
      return typeof status === "string" ? status.slice(0, 32) : "";
  }
}

// ---- the REST API --------------------------------------------------------------------------------

const keys = new Map<string, Promise<CryptoKey>>();

function privateKeyOf(pem: string): Promise<CryptoKey> {
  let key = keys.get(pem);
  if (!key) {
    const text = pem.replace(/\\n/g, "\n");
    const body =
      /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(
        text,
      )?.[1];
    if (!body)
      return Promise.reject(
        new Error("VONAGE_PRIVATE_KEY is not a PKCS#8 private key"),
      );
    const der = Uint8Array.from(atob(body.replace(/\s+/g, "")), (c) =>
      c.charCodeAt(0),
    );
    key = crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    key.catch(() => keys.delete(pem));
    keys.set(pem, key);
  }
  return key;
}

/**
 * The relay's JWT for Vonage's API: RS256 by the application's private key, 5 minutes, and an `acl`
 * (Vonage's documented `{"paths": {...}}` form) that lets it reach only the Voice API's calls.
 */
export async function vonageAppJwt(
  applicationId: string,
  privateKeyPem: string,
  now = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  const head = base64url(
    encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
  );
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        application_id: applicationId,
        acl: { paths: { "/v1/calls/**": {} } },
        iat,
        exp: iat + 300,
        jti: crypto.randomUUID(),
      }),
    ),
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    await privateKeyOf(privateKeyPem),
    encoder.encode(`${head}.${payload}`),
  );
  return `${head}.${payload}.${base64url(new Uint8Array(signature))}`;
}

/**
 * Vonage's call to change a live call: `{"action":"hangup"}`, or a transfer to a new NCCO; at the
 * call's region when it is Vonage's (`vonageApiBase`). Every request that carries the relay's
 * credentials is sent with `redirect: "manual"`, and a redirect is taken as a failure.
 */
export function modifyRequest(
  jwt: string,
  uuid: string,
  body: Record<string, unknown>,
  regionUrl?: unknown,
): { url: string; init: RequestInit } | null {
  if (!isVonageUuid(uuid)) return null;
  return {
    url: `${vonageApiBase(regionUrl)}/v1/calls/${uuid}`,
    init: {
      method: "PUT",
      redirect: "manual",
      headers: {
        authorization: `Bearer ${jwt}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  };
}

/** Vonage's call that places an outgoing call from the line's own number. */
export function createCallRequest(
  jwt: string,
  call: {
    from: string;
    to: string;
    ncco: Ncco;
    eventUrl: string;
    ringSeconds: number;
    maxSeconds: number;
  },
): { url: string; init: RequestInit } {
  return {
    url: `${VONAGE_API}/v1/calls`,
    init: {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: `Bearer ${jwt}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        to: [{ type: "phone", number: vonageDigits(call.to) }],
        from: { type: "phone", number: vonageDigits(call.from) },
        ncco: call.ncco,
        event_url: [call.eventUrl],
        event_method: "POST",
        ringing_timer: call.ringSeconds,
        length_timer: call.maxSeconds,
      }),
    },
  };
}
