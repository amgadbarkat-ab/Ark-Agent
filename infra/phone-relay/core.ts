/**
 * What the two phone relays share (#109): the Bun one (`relay.ts`, Docker) and the Workers one
 * (`worker/`). Types, limits, the TwiML callers hear, the prepaid balance's rules and arithmetic, the
 * messages between the relay and the install, and the checks done with WebCrypto (which both Bun and
 * Workers have). Nothing here touches a socket, a timer or storage: those are each platform's own.
 *
 * Nothing here ever puts a caller's number in a log line.
 */

export type Line = {
  /** A short name for logs, e.g. "demo-shop". */
  name: string;
  /** The Twilio number calls arrive on, E.164, e.g. "+302101234567". */
  number: string;
  /** SHA-256 (hex) of the line token the install presents. */
  tokenSha256: string;
  /** Where a call goes when the install hands it over, or is not connected. E.164. Optional. */
  fallback?: string;
  /** The ArkAgent customer whose prepaid phone balance pays for this line. None: not billed. */
  customerId?: string;
  /**
   * The SIP address this line takes calls on through a Twilio SIP Domain, `user@domain`, lower case,
   * with an unguessable user part (`cli.ts sip-line`). None: the line refuses SIP calls. Never found by
   * the number in a SIP address: anybody able to send into the domain could then call, and charge, any
   * line (Security Engineer, PR 250).
   */
  sip?: string;
  /**
   * The phone provider whose number this is (#109, Amgad 16 Dec 2026: not only Twilio). None: Twilio.
   * A line takes webhooks only on its own provider's routes, checked with that provider's key. Only
   * the Workers relay takes other providers' calls; the Bun relay is Twilio only.
   */
  provider?: "twilio" | "signalwire" | "telnyx" | "plivo" | "vonage";
};

/**
 * The providers a line may be on (#109): the one list the directory and the CLI both check against.
 */
export const PROVIDERS: readonly NonNullable<Line["provider"]>[] = [
  "twilio",
  "signalwire",
  "telnyx",
  "plivo",
  "vonage",
];

export function isProvider(
  value: unknown,
): value is NonNullable<Line["provider"]> {
  return PROVIDERS.includes(value as NonNullable<Line["provider"]>);
}

/** How the relay names each provider to people (the CLI's `lines`, its logs). */
export const PROVIDER_NAMES: Record<NonNullable<Line["provider"]>, string> = {
  twilio: "Twilio",
  signalwire: "SignalWire",
  telnyx: "Telnyx",
  plivo: "Plivo",
  vonage: "Vonage",
};

/** A SIP address as a line holds it: `user@domain`, lower case. */
export const SIP_LINE_ADDRESS =
  /^[a-z0-9][a-z0-9._-]{15,63}@[a-z0-9.-]{3,253}$/;

/**
 * The `user@domain` of a SIP address, lower case, without scheme, angle brackets or parameters, for
 * finding the line bound to it. Empty for anything that is not a SIP address.
 */
export function sipAddressOf(address: string): string {
  const trimmed = address.trim().replace(/^<|>$/g, "");
  if (!/^sips?:/i.test(trimmed)) return "";
  const bare =
    (trimmed.replace(/^sips?:/i, "").split(";")[0] ?? "")
      .split("?")[0]
      ?.toLowerCase() ?? "";
  // A port after the domain (`…sip.twilio.com:5060`) is not part of the address a line holds.
  const [user, host = ""] = bare.split("@");
  const bound = `${user}@${host.replace(/:\d{1,5}$/, "")}`;
  return SIP_LINE_ADDRESS.test(bound) ? bound : "";
}

export type Rates = { incoming: number; landline: number; mobile: number };

/** The balance as blackark.uk answers it (mils, 1/1000 euro), and as the install is told. */
export type BalanceView = {
  customerId: string;
  balanceMils: number;
  state: "ok" | "low" | "empty";
  minutesLeftAtLeast: number;
  topUpUrl: string;
  rates: Rates;
  /** This month's calls. Absent from a blackark.uk before v0.1.83. */
  month?: Spent;
  /** After a charge: what that whole call has cost so far. Absent as above. */
  call?: Spent;
};

/** Charged minutes, and what the balance paid for them (mils). */
export type Spent = { minutes: number; mils: number };

export type CallPart = {
  kind: "incoming" | "landline" | "mobile";
  seconds: number;
};

/**
 * The install asks the relay to dial (v0.1.72, Amgad 15 Dec 2026). Only after the person approved that
 * one call in the app; the relay still decides: the number, the balance and the limits are its own.
 */
export type DialMessage = { type: "dial"; requestId: string; to: string };

/** Why the relay did not dial. The install turns each into a sentence. */
export type DialRefusal =
  | "number"
  | "not-billed"
  | "unavailable"
  | "unreachable"
  | "balance"
  | "limit-live"
  | "limit-day"
  | "failed";

/** Desk → relay messages. Anything else is dropped. */
export type DeskMessage =
  | { type: "media"; callId: string; payload: string }
  | { type: "clear"; callId: string }
  | { type: "mark"; callId: string; name: string }
  | { type: "transfer"; callId: string }
  | { type: "hangup"; callId: string };

/** What Twilio's media socket sends (only the fields read). */
export type TwilioEvent = {
  event?: string;
  start?: {
    callSid?: string;
    streamSid?: string;
    customParameters?: Record<string, string>;
  };
  streamSid?: string;
  media?: { payload?: string; track?: string };
  dtmf?: { digit?: string };
  mark?: { name?: string };
};

export const E164 = /^\+[1-9]\d{6,14}$/;
export const CALL_SID = /^CA[0-9a-f]{32}$/;
export const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
export const LINE_NAME = /^[a-z0-9-]{2,40}$/;
export const CUSTOMER_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const MAX_FRAME = 64 * 1024;
export const MAX_AUDIO_B64 = 16 * 1024;
/** The one-time media key lives this long. */
export const PENDING_MS = 30_000;
/**
 * How long a call's audio socket may stay open on the Workers relay without starting a call
 * (Security Engineer, #109).
 */
export const IDLE_MEDIA_MS = 10_000;
const STATES = new Set(["ok", "low", "empty"]);
/** Unsent charges are tried again this often, for a day. */
export const RETRY_MS = 60_000;
/** Alerts about one outage, or the next one, are at least this far apart. */
export const ALERT_GAP_MS = 3600_000;
export const GIVE_UP_MS = 24 * 3600_000;
/** No call is longer than this; a meter past it is let go (a lost end-of-call report). */
export const MAX_CALL_MS = 4 * 3600_000;
/** A minute, and how long before its end the next one is set aside or the call ended. */
export const MINUTE_MS = 60_000;
export const MARGIN_MS = 12_000;
/** How often a low or used-up balance is asked again for a connected install (v0.1.49). */
export const REFRESH_MS = 5 * 60_000;
/**
 * The rates until blackark.uk has said its own: Partner Pack v1.3 (Amgad, 30 Nov 2026), the only rates,
 * in mils a minute (EUR 0.129 incoming, 0.140 to a Greek landline, 0.193 to a mobile).
 */
export const DEFAULT_RATES: Rates = {
  incoming: 129,
  landline: 140,
  mobile: 193,
};

// ---- outgoing calls (v0.1.72) --------------------------------------------------------------------

/** At most this many outgoing calls of one customer at once, and this many in any 24 hours. */
export const OUT_MAX_LIVE = 2;
export const OUT_MAX_DAY = 50;
export const DAY_MS = 24 * 3600_000;
/** How long an outgoing call may ring, and the longest it may last (Twilio ends it then). */
export const OUT_RING_SECONDS = 30;
export const OUT_MAX_SECONDS = 15 * 60;
/** An outgoing call's media key lives as long as the call may ring, and a little more. */
export const OUT_PENDING_MS = (OUT_RING_SECONDS + 30) * 1000;
export const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * The rate an outgoing call is charged at, or null when it may not be dialled. Only Greek numbers:
 * a landline (+30 2…, ten digits) at the landline rate, a mobile (+30 69…) at the mobile rate.
 * Premium-rate (90x), shared-cost (80x), personal (70x) and short codes, numbers abroad and anything
 * that is not E.164 are refused: what a customer pays must cover what the call costs.
 */
export function outgoingKind(number: string): "landline" | "mobile" | null {
  if (/^\+302\d{9}$/.test(number)) return "landline";
  if (/^\+3069\d{8}$/.test(number)) return "mobile";
  return null;
}

/** A `dial` message from the install, or null. */
export function parseDial(raw: string): DialMessage | null {
  let message: Partial<DialMessage>;
  try {
    message = JSON.parse(raw) as Partial<DialMessage>;
  } catch {
    return null;
  }
  if (
    message?.type !== "dial" ||
    typeof message.requestId !== "string" ||
    !REQUEST_ID.test(message.requestId) ||
    typeof message.to !== "string" ||
    message.to.length > 20
  )
    return null;
  return message as DialMessage;
}

/**
 * The line number a call is addressed to, from a phone number or a SIP address (#109, 16 Dec 2026).
 *
 * A Greek number at a SIP provider (Zadarma, Yuboto, didlogic, DIDWW, a telco's SIP trunk, a
 * customer's own phone system) sends its calls to a Twilio SIP Domain, and Twilio then puts the SIP
 * address in `To`: `sip:+30…@….sip.twilio.com`, rather than a number. The number is the part before
 * the `@`, written by the provider as `+30…`, `30…`, `0030…` or the Greek national ten digits. A SIP
 * address with no number in it names no line, and the caller hears the Greek sorry, as for a number
 * that is not a line here.
 */
export function lineNumberFromAddress(address: string): string {
  const trimmed = address.trim().replace(/^<|>$/g, "");
  if (!/^sips?:/i.test(trimmed)) return trimmed;
  let user = trimmed.replace(/^sips?:/i, "").split("@")[0] ?? "";
  user = user.split(";")[0] ?? "";
  try {
    user = decodeURIComponent(user);
  } catch {
    return "";
  }
  user = user.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(user)) return user;
  if (/^00[1-9]\d{7,14}$/.test(user)) return `+${user.slice(2)}`;
  // Greek national numbers: landlines start with 2, mobiles with 69, ten digits in all.
  if (/^(2\d{9}|69\d{8})$/.test(user)) return `+30${user}`;
  if (/^[1-9]\d{10,14}$/.test(user)) return `+${user}`;
  return "";
}

/**
 * The address a status report names its line by: an outgoing call's `From` is the line, an incoming
 * one's `To`. A phone number, or a SIP address to be matched against a line's bound address.
 */
export function lineNumberOf(form: Record<string, string>): string {
  return (form.Direction ?? "").startsWith("outbound")
    ? (form.From ?? "")
    : (form.To ?? "");
}

/** What an outgoing call's callee hears as it is ended for want of balance. */
export const OUT_TIME_UP =
  '<Say language="el-GR">Η κλήση τελειώνει τώρα. Ευχαριστούμε.</Say><Hangup/>';

/** The TwiML an answered outgoing call runs: its audio to the install, then it ends. */
export function outgoingTwiml(streamUrl: string, key: string): string {
  return `<Connect><Stream url="${xml(streamUrl)}"><Parameter name="key" value="${xml(key)}"/><Parameter name="direction" value="outgoing"/></Stream></Connect><Hangup/>`;
}

/** Twilio's REST call that places an outgoing call from the line's own number. */
export function dialRequest(
  accountSid: string,
  authToken: string,
  call: { from: string; to: string; twiml: string; statusCallback: string },
): { url: string; init: RequestInit } {
  return {
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`,
    init: {
      method: "POST",
      headers: {
        authorization: twilioBasicAuth(accountSid, authToken),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        To: call.to,
        From: call.from,
        Twiml: twimlText(call.twiml),
        StatusCallback: call.statusCallback,
        StatusCallbackMethod: "POST",
        Timeout: String(OUT_RING_SECONDS),
        TimeLimit: String(OUT_MAX_SECONDS),
      }).toString(),
    },
  };
}

// ---- TwiML ---------------------------------------------------------------------------------------

export function xml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Greek is read only by a named voice at Twilio (its warning 13512, 28 Dec 2026). Added as the TwiML
 * leaves for Twilio: the other providers read the same sentences with voices of their own.
 */
const TWILIO_GREEK = '<Say language="el-GR" voice="Google.el-GR-Standard-B">';
export function twilioVoice(body: string): string {
  return body.replaceAll('<Say language="el-GR">', TWILIO_GREEK);
}

export function twimlText(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

export function twiml(body: string): Response {
  return new Response(twimlText(body), {
    headers: { "content-type": "text/xml; charset=utf-8" },
  });
}

/** Greek first: the callers are in Greece. */
export const SORRY =
  '<Say language="el-GR">Λυπούμαστε, η γραμμή δεν είναι διαθέσιμη αυτή τη στιγμή. Παρακαλούμε καλέστε ξανά αργότερα.</Say><Hangup/>';

/** Not answered: the balance cannot pay a first minute. A rejected call is not billed by Twilio. */
export const BUSY = '<Reject reason="busy"/>';

/** The last seconds of a call the balance cannot pay another minute of. */
export const TIME_UP =
  '<Say language="el-GR">Ο διαθέσιμος χρόνος της γραμμής τελείωσε. Παρακαλούμε καλέστε ξανά αργότερα.</Say><Hangup/>';

/**
 * Dials the line's fallback. `action`, when billed, is where Twilio reports the forwarded minutes.
 *
 * `viaSip`: the call came in through a Twilio SIP Domain, so its caller is a SIP address, which
 * Twilio refuses as the caller ID of an ordinary call. The line's own number is shown instead; Twilio
 * accepts it once it is a Verified Caller ID on the account (#109, 16 Dec 2026).
 */
export function handOver(
  line: Line | undefined,
  action?: string,
  viaSip = false,
): string {
  if (!line?.fallback || !E164.test(line.fallback)) return SORRY;
  const callerId =
    viaSip && E164.test(line.number) ? ` callerId="${xml(line.number)}"` : "";
  return action
    ? `<Dial${callerId} action="${xml(action)}">${xml(line.fallback)}</Dial>`
    : `<Dial${callerId}>${xml(line.fallback)}</Dial>`;
}

/** Whether a caller arrived as a SIP address rather than a phone number. */
export function isSipAddress(address: string | undefined): boolean {
  return /^<?sips?:/i.test((address ?? "").trim());
}

/** Greek landlines start +302; anything else is charged at the mobile rate, the higher one. */
export function forwardKind(number: string): "landline" | "mobile" {
  return /^\+302\d{9}$/.test(number) ? "landline" : "mobile";
}

/** What parts of a call cost: whole minutes, each at its rate. */
export function costOf(parts: CallPart[], rates: Rates): number {
  return parts.reduce(
    (sum, part) =>
      sum + Math.ceil(Math.max(0, part.seconds) / 60) * rates[part.kind],
    0,
  );
}

/** A Twilio form's numbers, as a whole number of seconds. */
export function seconds(value: string | undefined): number {
  return Math.trunc(Number(value ?? 0)) || 0;
}

/** Statuses that end a call, after which nothing more is set aside for it. */
export const ENDED = ["completed", "busy", "failed", "no-answer", "canceled"];

// ---- the prepaid balance -------------------------------------------------------------------------

/** blackark.uk's answer, or null when anything is missing (then it counts as not answering). */
export function parseBalanceView(value: unknown): BalanceView | null {
  const view = value as BalanceView | null;
  const rates = view?.rates;
  const valid = Boolean(
    view &&
      typeof view === "object" &&
      typeof view.balanceMils === "number" &&
      STATES.has(view.state) &&
      typeof view.topUpUrl === "string" &&
      rates &&
      [rates.incoming, rates.landline, rates.mobile].every(
        (rate) => Number.isInteger(rate) && rate > 0,
      ),
  );
  if (!valid || !view) return null;
  const { month, call, ...rest } = view;
  return {
    ...rest,
    ...(isSpent(month) ? { month } : {}),
    ...(isSpent(call) ? { call } : {}),
  };
}

function isSpent(value: unknown): value is Spent {
  const spent = value as Spent | null | undefined;
  return [spent?.minutes, spent?.mils].every(
    (number) => Number.isSafeInteger(number) && Number(number) >= 0,
  );
}

/** What the install is told of the balance (the app shows it under Settings → Phone line). */
export function balanceMessage(view: BalanceView) {
  return {
    type: "phone.balance",
    balanceMils: view.balanceMils,
    state: view.state,
    minutesLeftAtLeast: view.minutesLeftAtLeast,
    topUpUrl: view.topUpUrl,
    ...(view.month
      ? { month: { minutes: view.month.minutes, mils: view.month.mils } }
      : {}),
  };
}

/** What a call has cost so far, its hand-over included: the app shows it beside the call. */
export function chargeMessage(callId: string, call: Spent) {
  return {
    type: "call.charge",
    callId,
    minutes: call.minutes,
    mils: call.mils,
  };
}

/** The line is paid from no prepaid balance, so the app has none to show or top up. */
export const UNBILLED_MESSAGE = { type: "phone.unbilled" };

/** BlackArk's internal alert when blackark.uk stops answering. Nothing about a customer or caller. */
export function outageAlert(billingUrl: string | undefined, now: Date) {
  return {
    subject: "ArkAgent phone relay: blackark.uk is not answering",
    body: [
      `Since ${now.toISOString()} (UTC) the phone relay cannot reach ${billingUrl ?? "the balance page"}.`,
      "",
      "Until it answers again, on each billed line ONE call per customer is answered on the last balance the relay knew, and further calls hear busy. The cost of that one call beyond what is later booked is BlackArk's, never the customer's.",
      "",
      "Please check blackark.uk (the checkin/phone page and its config). No further alert is sent for this outage; the relay logs when it recovers.",
    ].join("\n"),
  };
}

// ---- messages between the relay, Twilio and the install ------------------------------------------

export function parseDeskMessage(raw: string): DeskMessage | null {
  let message: DeskMessage;
  try {
    message = JSON.parse(raw) as DeskMessage;
  } catch {
    return null;
  }
  if (
    !message ||
    typeof message !== "object" ||
    typeof message.callId !== "string"
  )
    return null;
  return message;
}

/** The frame for Twilio's media socket a desk message turns into, or null (none, or not allowed). */
export function deskToTwilio(
  message: DeskMessage,
  streamSid: string | undefined,
): string | null {
  if (!streamSid) return null;
  switch (message.type) {
    case "media":
      return typeof message.payload === "string" &&
        message.payload.length <= MAX_AUDIO_B64
        ? JSON.stringify({
            event: "media",
            streamSid,
            media: { payload: message.payload },
          })
        : null;
    case "clear":
      return JSON.stringify({ event: "clear", streamSid });
    case "mark":
      return typeof message.name === "string" && message.name.length <= 64
        ? JSON.stringify({
            event: "mark",
            streamSid,
            mark: { name: message.name },
          })
        : null;
    default:
      return null;
  }
}

export function parseTwilioEvent(raw: string): TwilioEvent | null {
  try {
    const event = JSON.parse(raw) as TwilioEvent;
    return event && typeof event === "object" ? event : null;
  } catch {
    return null;
  }
}

/** The desk message a Twilio media, dtmf or mark event turns into, or null. */
export function twilioToDesk(
  event: TwilioEvent,
  callId: string,
): Record<string, unknown> | null {
  switch (event.event) {
    case "media":
      return typeof event.media?.payload === "string" &&
        event.media.payload.length <= MAX_AUDIO_B64
        ? { type: "media", callId, payload: event.media.payload }
        : null;
    case "dtmf":
      return /^[0-9*#]$/.test(event.dtmf?.digit ?? "")
        ? { type: "dtmf", callId, digit: event.dtmf?.digit }
        : null;
    case "mark":
      return { type: "mark", callId, name: event.mark?.name ?? "" };
    default:
      return null;
  }
}

// ---- checks and signatures, by WebCrypto ---------------------------------------------------------

const encoder = new TextEncoder();

function bytesToBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** What Twilio signs: the URL, then each form field sorted, as key+value. */
export function signatureBase(
  url: string,
  params: Record<string, string>,
): string {
  return (
    url +
    Object.keys(params)
      .sort()
      .map((key) => key + params[key])
      .join("")
  );
}

async function hmac(
  algorithm: "SHA-1" | "SHA-256",
  secret: string,
  data: string,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(data));
}

export async function hmacSha1Base64(
  secret: string,
  data: string,
): Promise<string> {
  return bytesToBase64(new Uint8Array(await hmac("SHA-1", secret, data)));
}

export async function sha256HexWeb(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Compares in time that depends only on the length. */
export function sameText(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++)
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/** The headers blackark.uk's phone page checks: the time, and HMAC-SHA256 of "time.body". */
export async function billingHeaders(
  secret: string,
  body: string,
  time = Math.floor(Date.now() / 1000),
): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    "x-ark-time": String(time),
    "x-ark-signature": hex(await hmac("SHA-256", secret, `${time}.${body}`)),
  };
}

export function twilioBasicAuth(accountSid: string, authToken: string) {
  return `Basic ${bytesToBase64(encoder.encode(`${accountSid}:${authToken}`))}`;
}

/** Twilio's REST call that moves a live call to new TwiML: a hand-over or a hang-up. */
export function redirectRequest(
  accountSid: string,
  authToken: string,
  callId: string,
  body: string,
): { url: string; init: RequestInit } | null {
  if (!CALL_SID.test(callId)) return null;
  return {
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls/${callId}.json`,
    init: {
      method: "POST",
      headers: {
        authorization: twilioBasicAuth(accountSid, authToken),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        Twiml: twimlText(twilioVoice(body)),
      }).toString(),
    },
  };
}

/** A random key, URL-safe, `bytes` long before encoding. */
export function randomKey(bytes = 24): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return bytesToBase64(raw)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
