/**
 * A line at SignalWire on the Workers relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not tied to
 * Twilio). SignalWire's Compatibility API (cXML, "LaML") speaks Twilio's contract: the same webhook
 * fields, `<Connect><Stream>` with the same WebSocket messages, `<Dial action>`, `<Reject>`, and the
 * same REST calls. So the line object's Twilio code carries a SignalWire call as it is; only what
 * differs is here. From SignalWire's public documentation, read on 16 Dec 2026:
 *
 * - **Webhooks** are signed with the project's **Signing Key** (Dashboard → API Credentials), not its
 *   API token, in `X-SignalWire-Signature` (the legacy `X-Twilio-Signature` is sent as an alias).
 *   For a form-encoded cXML webhook the signature is Twilio's: HMAC-SHA1 over the URL and the sorted
 *   fields, base64, and SignalWire's validators accept the URL with or without the standard port.
 *   Its newer SDKs also accept HMAC-SHA1 over the URL and the raw body, hex. Both are accepted here,
 *   both keyed with the Signing Key; nothing unsigned is.
 * - **The account** is the project: `AccountSid` in every webhook is the Project ID, a UUID.
 * - **Call ids** are UUIDs, not Twilio's `CA` + 32 hex. blackark.uk takes only the latter, so a charge
 *   names a SignalWire call by `CA` + the first 32 hex of SHA-256("signalwire:" + its id).
 * - **REST** is at the space, `https://<space>.signalwire.com/api/laml/2010-04-01/Accounts/<project>/…`,
 *   Basic auth with the Project ID and an API token.
 * - **No inline cXML** is documented for creating or updating a call (Twilio's `Twiml`), nor a
 *   `TimeLimit`. So the relay hands SignalWire a `Url` to fetch the cXML from (`/signalwire/next/…`,
 *   single use, signed like any webhook), and ends an outgoing call at 15 minutes itself.
 *
 * Not yet tried on a real call.
 */
import {
  CALL_SID,
  hmacSha1Base64,
  LINE_NAME,
  type Line,
  lineNumberOf,
  OUT_MAX_SECONDS,
  OUT_RING_SECONDS,
  SORRY,
  sameText,
  sha256HexWeb,
  signatureBase,
  twiml,
} from "../core";
import type { Env } from "./types";

/** A SignalWire Project ID, and a call's id: both UUIDs. */
export const SW_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The space's own address: credentials go to nothing else. */
export const SW_SPACE = /^[a-z0-9][a-z0-9-]{0,62}\.signalwire\.com$/;
/** The longest an outgoing SignalWire call may last, in minutes (Twilio's TimeLimit, kept here). */
export const SW_OUT_MAX_MINUTES = OUT_MAX_SECONDS / 60;

const MAX_FORM = 16 * 1024;
const encoder = new TextEncoder();

/** Whether SignalWire is set up: its space, project, API token and Signing Key. */
export function signalwireReady(env: Env): boolean {
  return Boolean(
    SW_SPACE.test(env.SIGNALWIRE_SPACE ?? "") &&
      SW_UUID.test(env.SIGNALWIRE_PROJECT_ID ?? "") &&
      env.SIGNALWIRE_API_TOKEN?.trim() &&
      env.SIGNALWIRE_SIGNING_KEY?.trim(),
  );
}

/** A call id as the line's provider writes it. */
export function validCallId(line: Line | null | undefined, id: string) {
  return line?.provider === "signalwire" ? SW_UUID.test(id) : CALL_SID.test(id);
}

/**
 * The id blackark.uk is given for a call: Twilio's own, or, for a SignalWire call, `CA` + the first
 * 32 hex of SHA-256("signalwire:" + id). The same call always gives the same id, so a charge sent
 * again is still booked once; the prefix keeps it apart from any other provider's id.
 */
export async function billingCallId(
  line: Line | null | undefined,
  id: string,
): Promise<string> {
  if (line?.provider !== "signalwire") return id;
  return `CA${(await sha256HexWeb(`signalwire:${id}`)).slice(0, 32)}`;
}

/** The routes a line's provider calls the relay on. */
export function routePrefix(line: Line | null | undefined): string {
  return line?.provider === "signalwire" ? "/signalwire" : "/twilio";
}

async function hmacSha1Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  return [
    ...new Uint8Array(
      await crypto.subtle.sign("HMAC", key, encoder.encode(data)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The same URL with the standard port written in, as SignalWire's validators also try. */
function withPort(url: string): string {
  return url.replace(/^(https:\/\/[^/:?#]+)(?=[/?#]|$)/, "$1:443");
}

/**
 * The form of a webhook SignalWire signed with this project's Signing Key, for this project, or null.
 * `url` is exactly the address SignalWire was given, query included.
 */
export async function signalwireSignedForm(
  request: Request,
  env: Env,
  url: string,
): Promise<Record<string, string> | null> {
  const signature =
    request.headers.get("x-signalwire-signature") ??
    request.headers.get("x-twilio-signature") ??
    "";
  const key = env.SIGNALWIRE_SIGNING_KEY?.trim() ?? "";
  const text = await request.text();
  if (!signature || !key || text.length > MAX_FORM) return null;
  const params: Record<string, string> = {};
  for (const [name, value] of new URLSearchParams(text)) params[name] = value;
  let signed = false;
  for (const address of [url, withPort(url)]) {
    const expected = [
      await hmacSha1Base64(key, signatureBase(address, params)),
      await hmacSha1Hex(key, address + text),
    ];
    // Every candidate is compared, so the time taken does not say which came close.
    for (const candidate of expected)
      if (sameText(signature, candidate)) signed = true;
  }
  if (!signed) return null;
  if (params.AccountSid !== env.SIGNALWIRE_PROJECT_ID) return null;
  return params;
}

function swAuth(env: Env): string {
  const pair = `${env.SIGNALWIRE_PROJECT_ID}:${env.SIGNALWIRE_API_TOKEN?.trim() ?? ""}`;
  let text = "";
  for (const byte of encoder.encode(pair)) text += String.fromCharCode(byte);
  return `Basic ${btoa(text)}`;
}

function callsUrl(env: Env, callId?: string): string {
  return `https://${env.SIGNALWIRE_SPACE}/api/laml/2010-04-01/Accounts/${encodeURIComponent(env.SIGNALWIRE_PROJECT_ID ?? "")}/Calls${callId ? `/${callId}` : ""}.json`;
}

/** SignalWire's REST call that moves a live call to the cXML at `url`: a hand-over or a hang-up. */
export function swRedirectRequest(
  env: Env,
  callId: string,
  url: string,
): { url: string; init: RequestInit } | null {
  if (!signalwireReady(env) || !SW_UUID.test(callId)) return null;
  return {
    url: callsUrl(env, callId),
    init: {
      method: "POST",
      headers: {
        authorization: swAuth(env),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ Url: url, Method: "POST" }).toString(),
    },
  };
}

/** SignalWire's REST call that places an outgoing call from the line's own number. */
export function swDialRequest(
  env: Env,
  call: { from: string; to: string; url: string; statusCallback: string },
): { url: string; init: RequestInit } {
  return {
    url: callsUrl(env),
    init: {
      method: "POST",
      headers: {
        authorization: swAuth(env),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        To: call.to,
        From: call.from,
        Url: call.url,
        Method: "POST",
        StatusCallback: call.statusCallback,
        StatusCallbackMethod: "POST",
        Timeout: String(OUT_RING_SECONDS),
      }).toString(),
    },
  };
}

/**
 * The Greek sentences with SignalWire's voice for Greek, when COO set one (`SIGNALWIRE_SAY_VOICE`,
 * e.g. a Google or Azure Greek voice from SignalWire's text-to-speech list). Unset: as for Twilio.
 */
async function withVoice(response: Response, env: Env): Promise<Response> {
  const voice = env.SIGNALWIRE_SAY_VOICE?.trim() ?? "";
  if (
    !/^[A-Za-z0-9._:-]{1,80}$/.test(voice) ||
    !(response.headers.get("content-type") ?? "").includes("xml")
  )
    return response;
  const text = (await response.text()).replaceAll(
    '<Say language="el-GR">',
    `<Say language="el-GR" voice="${voice}">`,
  );
  return new Response(text, {
    status: response.status,
    headers: response.headers,
  });
}

/** What the Worker gives this module: finding lines and reaching their objects. */
export type SignalwireDeps = {
  byNumber(env: Env, address: string): Promise<Line | null>;
  toLine(env: Env, line: Line, path: string, body?: unknown): Promise<Response>;
  lineObject(
    env: Env,
    name: string,
  ): { fetch(request: Request): Promise<Response> };
};

/** `/signalwire/*`: SignalWire's webhooks and media streams, for SignalWire lines only. */
export async function signalwireRoute(
  request: Request,
  env: Env,
  deps: SignalwireDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!signalwireReady(env))
    return new Response("SignalWire is not set up.", { status: 503 });
  if (path.startsWith("/signalwire/media/")) {
    const name = path.slice("/signalwire/media/".length);
    if (
      !LINE_NAME.test(name) ||
      request.headers.get("upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response("Expected a WebSocket.", { status: 426 });
    // The line's object checks the one-time key in the stream's first message, as for Twilio.
    return deps
      .lineObject(env, name)
      .fetch(
        new Request("https://line/media", {
          headers: { upgrade: "websocket" },
        }),
      );
  }
  if (request.method !== "POST")
    return new Response("Not found", { status: 404 });
  const publicUrl = `${env.PUBLIC_BASE_URL.replace(/\/+$/, "")}${path}${url.search}`;
  const next = /^\/signalwire\/next\/([a-z0-9-]{2,40})$/.exec(path);
  if (next) {
    const form = await signalwireSignedForm(request, env, publicUrl);
    if (!form) return new Response("Forbidden", { status: 403 });
    const key = url.searchParams.get("k") ?? "";
    return withVoice(
      await deps.lineObject(env, next[1] as string).fetch(
        new Request("https://line/next", {
          method: "POST",
          body: JSON.stringify({ key, callId: form.CallSid ?? "" }),
        }),
      ),
      env,
    );
  }
  if (
    path !== "/signalwire/voice" &&
    path !== "/signalwire/status" &&
    path !== "/signalwire/dialed"
  )
    return new Response("Not found", { status: 404 });
  const form = await signalwireSignedForm(request, env, publicUrl);
  if (!form) return new Response("Forbidden", { status: 403 });
  const found = await deps.byNumber(
    env,
    path === "/signalwire/status" ? lineNumberOf(form) : (form.To ?? ""),
  );
  // Only a SignalWire line: a Twilio line's calls come signed by Twilio, on Twilio's routes.
  const line = found?.provider === "signalwire" ? found : null;
  const known = line && SW_UUID.test(form.CallSid ?? "");
  if (path === "/signalwire/voice")
    return withVoice(
      known ? await deps.toLine(env, line, "/voice", form) : twiml(SORRY),
      env,
    );
  if (path === "/signalwire/status")
    return known
      ? deps.toLine(env, line, "/status", form)
      : new Response(null, { status: 204 });
  return known ? deps.toLine(env, line, "/dialed", form) : twiml("<Hangup/>");
}
