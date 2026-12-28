/**
 * One phone line on the Workers relay: a Durable Object per line, named by the line's name. It holds
 * the install's `/line` socket and each live call's Twilio media socket (Hibernation API: the runtime
 * keeps them open while the object sleeps), and the line's prepaid balance in SQLite: what each live
 * call has set aside (its meter), charges blackark.uk has not taken yet, and the last balance known.
 *
 * TIME. One alarm per object, set to the earliest of: a live call's next minute (12 s before the one
 * it is in ends: the next is set aside, or the call hears the Greek sentence and ends), the retry of
 * unsent charges (every minute, for a day), and, while the install is connected and the balance is
 * low, used up or unknown, the re-ask of blackark.uk (every 5 minutes, v0.1.49).
 *
 * The rules are the Bun relay's (`../relay.ts`), from `../core.ts`. This object keeps no caller
 * number: it reaches the install as the media stream's own parameter, and no log line carries it.
 *
 * VONAGE (#109, 16 Dec 2026). A line whose provider is Vonage runs the same rules; only the edges are
 * Vonage's (`./vonage.ts`): its webhooks answer with an NCCO, a live call is changed through its API
 * (hang-up, or a transfer to the Greek sentence or the fallback), its media socket carries 16-bit PCM
 * that is converted to and from the install's μ-law (`./vonage-audio.ts`), and its call uuid is
 * known to the install and blackark.uk by a `CA…` id made from it (`vonage_calls` maps it back).
 */
import {
  ACCOUNT_SID,
  type BalanceView,
  BUSY,
  balanceMessage,
  billingHeaders,
  CALL_SID,
  type CallPart,
  chargeMessage,
  costOf,
  DAY_MS,
  DEFAULT_RATES,
  type DialMessage,
  type DialRefusal,
  deskToTwilio,
  dialRequest,
  E164,
  ENDED,
  forwardKind,
  GIVE_UP_MS,
  handOver,
  IDLE_MEDIA_MS,
  isSipAddress,
  type Line,
  lineNumberFromAddress,
  MARGIN_MS,
  MAX_AUDIO_B64,
  MAX_CALL_MS,
  MAX_FRAME,
  MINUTE_MS,
  OUT_MAX_DAY,
  OUT_MAX_LIVE,
  OUT_MAX_SECONDS,
  OUT_PENDING_MS,
  OUT_RING_SECONDS,
  OUT_TIME_UP,
  outgoingKind,
  outgoingTwiml,
  PENDING_MS,
  PROVIDER_NAMES,
  parseBalanceView,
  parseDeskMessage,
  parseDial,
  parseTwilioEvent,
  type Rates,
  REFRESH_MS,
  RETRY_MS,
  randomKey,
  redirectRequest,
  SORRY,
  seconds,
  sha256HexWeb,
  TIME_UP,
  twilioToDesk,
  twiml,
  UNBILLED_MESSAGE,
  xml,
} from "../core";
import { call } from "./directory-object";
import {
  deskToPlivo,
  PLIVO_AUTH_ID,
  PLIVO_BUSY,
  PLIVO_NONCE_HEADER,
  PLIVO_UUID,
  plivoCallId,
  plivoDialRequest,
  plivoEvent,
  plivoHandOver,
  plivoHangupRequest,
  plivoKey,
  plivoNumber,
  plivoRequestOf,
  plivoSay,
  plivoStatus,
  plivoStream,
  plivoTimeUp,
  plivoTransferRequest,
  plivoXml,
} from "./plivo";
import {
  billingCallId,
  lastSentence,
  routePrefix,
  SW_END_RETRY_MS,
  SW_END_TRIES,
  SW_OUT_MAX_MINUTES,
  signalwireReady,
  swCallIdOf,
  swDialRequest,
  swEndRequest,
  swRedirectRequest,
  validCallId,
} from "./signalwire";
import {
  decodeState,
  type Ended,
  fromTelnyxMedia,
  TELNYX_BYE_RETRY_MS,
  TelnyxCalls,
  type TelnyxEvent,
  telnyxCallId,
  telnyxReady,
  toTelnyxMedia,
} from "./telnyx";
import type {
  CfWebSocket,
  DurableObjectState,
  Env,
  Platform,
  SqlStorage,
} from "./types";
import {
  callIdOfUuid,
  createCallRequest,
  e164OfVonage,
  forwardNcco,
  isVonageUuid,
  modifyRequest,
  type Ncco,
  nccoResponse,
  sayOf,
  talk,
  twilioStatusOf,
  VONAGE_JTI_MS,
  vonageAccepted,
  vonageApiBase,
  vonageAppJwt,
  vonageConfig,
  websocketConnect,
} from "./vonage";
import {
  deskPayloadToL16,
  frameBytes,
  l16ToDeskPayload,
  rateOf,
  splitFrames,
} from "./vonage-audio";

/** The header the Worker names the line in; set only by this Worker's own code. */
export const LINE_HEADER = "x-phone-line";
/** An install may send this to keep its socket warm; the runtime answers without waking the object. */
export const PING = '{"type":"ping"}';
export const PONG = '{"type":"pong"}';
/** How long an outgoing Vonage call's early end is kept for the call to be stored (L5). */
/** How long a call's cost waits for an install that is not connected. */
const UNTOLD_MS = 30 * 24 * 3600_000;
const VONAGE_EARLY_MS = 60_000;

type DeskAttachment = { kind: "desk" };
type TwilioAttachment = {
  kind: "twilio";
  /** The media socket is Telnyx's (#109): its frames are turned into Twilio's and back. */
  telnyx?: boolean;
  /** The stream is Plivo's (#109, 16 Dec 2026): its frames are Plivo's, turned into Twilio's. */
  plivo?: boolean;
  callId?: string;
  streamSid?: string;
  startedAt?: number;
  ended?: boolean;
  /** When the socket was opened: one that starts no call is closed after a short while. */
  openedAt?: number;
};

/** A Vonage call's media socket (tagged "twilio" too: the tag means a call's media socket). */
type VonageAttachment = {
  kind: "vonage";
  callId?: string;
  rate?: 8000 | 16000;
  startedAt?: number;
  ended?: boolean;
  /** When the socket was opened: one that starts no call is closed after a short while. */
  openedAt?: number;
};

/** A Vonage webhook the Worker verified: Vonage's body, the token's `jti`, a forwarded leg's key. */
type VonageSigned = {
  event?: Record<string, unknown>;
  jti?: unknown;
  leg?: unknown;
};

/** An outgoing call (v0.1.72): its rate, when it was dialled, and whether it is still going. */
type OutgoingRow = {
  call: string;
  request: string;
  kind: "landline" | "mobile";
  at: number;
  live: number;
};

type MeterRow = {
  call: string;
  started: number;
  minutes: number;
  reserved: number;
  reserved_forward: number;
  forward: "landline" | "mobile" | null;
  ending: number;
};

export class LineObject {
  private sql: SqlStorage;
  private minuteMs: number;
  private marginMs: number;
  private refreshMs: number;
  private retryMs: number;
  /** Live calls' media sockets by call id; rebuilt from attachments after hibernation. */
  private calls = new Map<string, CfWebSocket>();
  /** The line's Telnyx calls (#109): their ids, and the steps that wait on Telnyx's webhooks. */
  private telnyx: TelnyxCalls;
  /** The install's audio for a Vonage call short of a whole 20 ms frame, until the next comes. */
  private carries = new Map<string, Uint8Array>();
  private idleMediaMs: number;

  constructor(
    private state: DurableObjectState,
    private env: Env,
    private platform: Platform,
  ) {
    this.sql = state.storage.sql;
    this.minuteMs = platform.timing?.minuteMs ?? MINUTE_MS;
    this.marginMs = platform.timing?.marginMs ?? MARGIN_MS;
    this.refreshMs = platform.timing?.refreshMs ?? REFRESH_MS;
    this.retryMs = platform.timing?.retryMs ?? RETRY_MS;
    this.idleMediaMs = platform.timing?.idleMediaMs ?? IDLE_MEDIA_MS;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS meters (call TEXT PRIMARY KEY, started INTEGER NOT NULL, minutes INTEGER NOT NULL, reserved INTEGER NOT NULL, reserved_forward INTEGER NOT NULL, forward TEXT, ending INTEGER NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS unsent (id INTEGER PRIMARY KEY AUTOINCREMENT, call TEXT NOT NULL, parts TEXT NOT NULL, first_at INTEGER NOT NULL, cost INTEGER NOT NULL)",
    );
    this.sql.exec(
      // What each call has cost, kept only until the install has been told (30 days at most).
      "CREATE TABLE IF NOT EXISTS untold (call TEXT PRIMARY KEY, minutes INTEGER NOT NULL, mils INTEGER NOT NULL, at INTEGER NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS pending (key TEXT PRIMARY KEY, call TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    // Calls that came in through a SIP Domain: their hand-over shows the line's own number (#109).
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS via_sip (call TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    // Outgoing calls of the last 24 hours, for the limits; never the number dialled.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS outgoing (call TEXT PRIMARY KEY, request TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, live INTEGER NOT NULL)",
    );
    // SignalWire (#109): the cXML a call fetches next, by the SHA-256 of a one-time key, single use.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS sw_next (key TEXT PRIMARY KEY, call TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    // SignalWire (S1): calls to end with REST Status=completed, when, and how often it failed; kept
    // until it is taken or the status callback says the call ended.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS sw_ends (call TEXT PRIMARY KEY, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)",
    );
    this.telnyx = new TelnyxCalls(this.sql, env, platform);
    // A Plivo line's calls (#109, 16 Dec 2026): the id the install sees, Plivo's call UUID (an
    // outgoing call's once answered) and its request UUID; and callbacks already acted on, as
    // Plivo may send one again.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS plivo_calls (call TEXT PRIMARY KEY, uuid TEXT, request TEXT, at INTEGER NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS plivo_done (key TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    // Every X-Plivo-Signature-V3-Nonce this line has taken, for two days: a signed request is
    // taken once (Security Engineer, P2).
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS plivo_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    // Vonage calls of the last day: the relay's `CA…` id, Vonage's uuid and its conversation (#109).
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS vonage_calls (call TEXT PRIMARY KEY, uuid TEXT NOT NULL, conversation TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL)",
    );
    // A Vonage call's forwarded legs: the SHA-256 of the key in the leg's own event route, its call,
    // the leg's uuid once it reports, whether its end was charged, and whether its call has ended
    // (1: hang the leg up when it reports; 2: hung up). Webhook token ids seen in the last 10
    // minutes, refused if seen again. An outgoing call's end that came before the call was stored.
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS vonage_legs (key TEXT PRIMARY KEY, call TEXT NOT NULL, leg TEXT NOT NULL, charged INTEGER NOT NULL, ended INTEGER NOT NULL, at INTEGER NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS vonage_seen (jti TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS vonage_early (uuid TEXT PRIMARY KEY, status TEXT NOT NULL, duration TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    state.setWebSocketAutoResponse(platform.autoResponse(PING, PONG));
  }

  // ---- storage ---------------------------------------------------------------------------------

  private meta(key: string): string | undefined {
    return this.sql
      .exec<{ v: string }>("SELECT v FROM meta WHERE k = ?", key)
      .toArray()[0]?.v;
  }
  private setMeta(key: string, value: string | null) {
    if (value === null) this.sql.exec("DELETE FROM meta WHERE k = ?", key);
    else
      this.sql.exec(
        "INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)",
        key,
        value,
      );
  }

  private line(): Line | null {
    const text = this.meta("line");
    return text ? (JSON.parse(text) as Line) : null;
  }
  private wallet(): BalanceView | null {
    const text = this.meta("wallet");
    return text ? (JSON.parse(text) as BalanceView) : null;
  }
  private meter(callId: string): MeterRow | undefined {
    return this.sql
      .exec<MeterRow>("SELECT * FROM meters WHERE call = ?", callId)
      .toArray()[0];
  }

  private outgoing(callId: string): OutgoingRow | undefined {
    return this.sql
      .exec<OutgoingRow>("SELECT * FROM outgoing WHERE call = ?", callId)
      .toArray()[0];
  }

  private billing() {
    const url = this.env.BILLING_URL?.trim();
    const secret = this.env.RELAY_SECRET?.trim();
    return url && secret ? { url, secret } : null;
  }

  /** The line's customer, when it is billed (and billing is set up). */
  private customer(): string | null {
    return this.billing() ? (this.line()?.customerId ?? null) : null;
  }

  private rates(): Rates {
    return this.wallet()?.rates ?? DEFAULT_RATES;
  }

  /** The balance less what live calls have set aside and what is not yet charged. */
  private available(): number {
    const wallet = this.wallet();
    if (!wallet) return 0;
    const [held] = this.sql
      .exec<{ total: number }>(
        "SELECT (SELECT COALESCE(SUM(reserved), 0) FROM meters) + (SELECT COALESCE(SUM(cost), 0) FROM unsent) AS total",
      )
      .toArray();
    return wallet.balanceMils - (held?.total ?? 0);
  }

  // ---- sockets ---------------------------------------------------------------------------------

  private desk(): CfWebSocket | undefined {
    return this.state
      .getWebSockets("desk")
      .find(
        (socket) => socket.readyState === undefined || socket.readyState === 1,
      );
  }

  private toDesk(message: Record<string, unknown>): boolean {
    const desk = this.desk();
    if (!desk) return false;
    desk.send(JSON.stringify(message));
    return true;
  }

  private tellDesk(view: BalanceView) {
    this.toDesk(balanceMessage(view));
  }

  /** A call's cost, for the app's call list: now, or once the install is connected again. */
  private tellCost(callId: string, view: BalanceView) {
    if (!view.call || this.toDesk(chargeMessage(callId, view.call))) return;
    this.sql.exec("DELETE FROM untold WHERE at < ?", Date.now() - UNTOLD_MS);
    this.sql.exec(
      "INSERT OR REPLACE INTO untold (call, minutes, mils, at) VALUES (?, ?, ?, ?)",
      callId,
      view.call.minutes,
      view.call.mils,
      Date.now(),
    );
  }

  private tellUntold() {
    for (const row of this.sql
      .exec<{ call: string; minutes: number; mils: number }>(
        "SELECT call, minutes, mils FROM untold ORDER BY at",
      )
      .toArray())
      if (this.toDesk(chargeMessage(row.call, row)))
        this.sql.exec("DELETE FROM untold WHERE call = ?", row.call);
  }

  private twilioSocket(callId: string): CfWebSocket | undefined {
    const known = this.calls.get(callId);
    if (known) return known;
    for (const socket of this.state.getWebSockets("twilio")) {
      const attachment = socket.deserializeAttachment() as TwilioAttachment;
      if (attachment?.callId) this.calls.set(attachment.callId, socket);
    }
    return this.calls.get(callId);
  }

  private log(text: string) {
    this.platform.log(text);
  }

  // ---- outside services ------------------------------------------------------------------------

  private directory() {
    return this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName("directory"));
  }

  /** Moves a live call to new TwiML through its provider's API: hand-over or hang-up. */
  private async redirect(callId: string, body: string): Promise<boolean> {
    const line = this.line();
    // A Telnyx call is changed by Telnyx's commands, from the same TwiML (#109).
    if (this.telnyx.has(callId))
      return line
        ? this.telnyx.apply(callId, body, line, "redirect", this.byeMs())
        : false;
    // A Plivo call: Plivo is told to hang up, or to fetch its next XML from this relay (#109).
    if (this.isPlivo()) return this.plivoRedirect(callId, body);
    // A Vonage call: a hang-up, or a transfer to a new NCCO, through Vonage's API (#109).
    if (line?.provider === "vonage") return this.vonageRedirect(callId, body);
    // A SignalWire call: a hang-up through REST Status=completed, new cXML through a Url (S1).
    if (line?.provider === "signalwire")
      return this.swRedirect(line, callId, body);
    const request = redirectRequest(
      this.env.TWILIO_ACCOUNT_SID,
      this.env.TWILIO_AUTH_TOKEN,
      callId,
      body,
    );
    if (!request) return false;
    const response = await this.platform
      .fetch(request.url, request.init)
      .catch(() => null);
    return Boolean(response?.ok);
  }

  /**
   * SignalWire documents no inline cXML for a call: the cXML is kept here under a one-time key, and
   * SignalWire fetches it from `/signalwire/next/<line>?k=…`, signed like any webhook (#109).
   */
  private async nextUrl(
    line: Line,
    callId: string,
    body: string,
  ): Promise<string> {
    const key = randomKey();
    const now = Date.now();
    this.sql.exec("DELETE FROM sw_next WHERE at < ?", now - OUT_PENDING_MS);
    this.sql.exec(
      "INSERT INTO sw_next (key, call, body, at) VALUES (?, ?, ?, ?)",
      await sha256HexWeb(key),
      callId,
      body,
      now,
    );
    return `${this.env.PUBLIC_BASE_URL.replace(/\/+$/, "")}/signalwire/next/${line.name}?k=${key}`;
  }

  /**
   * A live SignalWire call moved to new TwiML (S1). SignalWire takes no TimeLimit, so the relay's
   * hang-up must not depend on SignalWire fetching cXML: a hang-up is REST Status=completed; a last
   * sentence plays through cXML, then the call is ended the same way once it has had its time, or at
   * once if the cXML redirect failed.
   */
  private async swRedirect(
    line: Line,
    callId: string,
    body: string,
  ): Promise<boolean> {
    if (body === "<Hangup/>") return this.swEnd(callId, Date.now());
    const request = swRedirectRequest(
      this.env,
      callId,
      await this.nextUrl(line, callId, body),
    );
    const response = request
      ? await this.platform.fetch(request.url, request.init).catch(() => null)
      : null;
    const ok = Boolean(response?.ok);
    if (lastSentence(body)) {
      if (!ok) return this.swEnd(callId, Date.now());
      await this.swEnd(callId, Date.now() + this.byeMs());
    }
    return ok;
  }

  /**
   * Ends a SignalWire call with REST Status=completed at `due` (now, or after a last sentence). It is
   * kept until SignalWire takes it or the status callback says the call ended; one that fails is sent
   * again at the next alarm. True when it was taken now.
   */
  private async swEnd(callId: string, due: number): Promise<boolean> {
    const now = Date.now();
    this.sql.exec(
      "INSERT INTO sw_ends (call, due, tries, at) VALUES (?, ?, 0, ?) ON CONFLICT (call) DO UPDATE SET due = MIN(due, excluded.due)",
      callId,
      due,
      now,
    );
    if (due > now) return false;
    return this.swEndNow(callId);
  }

  private async swEndNow(callId: string): Promise<boolean> {
    const request = swEndRequest(this.env, callId);
    const response = request
      ? await this.platform.fetch(request.url, request.init).catch(() => null)
      : null;
    if (response?.ok) {
      this.sql.exec("DELETE FROM sw_ends WHERE call = ?", callId);
      return true;
    }
    const [row] = this.sql
      .exec<{ tries: number }>(
        "SELECT tries FROM sw_ends WHERE call = ?",
        callId,
      )
      .toArray();
    if (!row) return false;
    if (row.tries + 1 >= SW_END_TRIES) {
      this.sql.exec("DELETE FROM sw_ends WHERE call = ?", callId);
      this.log(
        `call ${callId} line=${this.line()?.name}: SignalWire REFUSED ${SW_END_TRIES} hang-ups; left`,
      );
      return false;
    }
    this.sql.exec(
      "UPDATE sw_ends SET tries = tries + 1, due = ? WHERE call = ?",
      Date.now() + Math.min(SW_END_RETRY_MS, this.byeMs()),
      callId,
    );
    return false;
  }

  /** The alarm: every SignalWire hang-up that is due, or due again after a failure. */
  private async swEndsDue(now: number) {
    for (const row of this.sql
      .exec<{ call: string }>(
        "SELECT call FROM sw_ends WHERE due <= ? LIMIT 40",
        now,
      )
      .toArray())
      await this.swEndNow(row.call);
  }

  private nextSwEnd(): number | null {
    const [row] = this.sql
      .exec<{ at: number | null }>("SELECT MIN(due) AS at FROM sw_ends")
      .toArray();
    return row?.at ?? null;
  }

  /** SignalWire fetches the cXML kept for its call: once, for that call only, else it hangs up. */
  private async next(form: Record<string, string>, line: Line) {
    const hash = await sha256HexWeb(String(form.key ?? ""));
    const [entry] = this.sql
      .exec<{ call: string; body: string; at: number }>(
        "SELECT call, body, at FROM sw_next WHERE key = ?",
        hash,
      )
      .toArray();
    this.sql.exec("DELETE FROM sw_next WHERE key = ?", hash);
    if (
      line.provider !== "signalwire" ||
      !entry ||
      entry.call !== form.callId ||
      Date.now() - entry.at > OUT_PENDING_MS
    )
      return twiml("<Hangup/>");
    return twiml(entry.body);
  }

  private async ask(
    body: Record<string, unknown>,
  ): Promise<BalanceView | null> {
    const billing = this.billing();
    if (!billing) return null;
    const text = JSON.stringify(body);
    const response = await this.platform
      .fetch(billing.url, {
        method: "POST",
        headers: await billingHeaders(billing.secret, text),
        body: text,
        signal: AbortSignal.timeout(3000),
      })
      .catch(() => null);
    const view = response?.ok
      ? parseBalanceView(await response.json().catch(() => null))
      : null;
    if (!view) {
      await this.billingFailed();
      return null;
    }
    await this.billingAnswered();
    this.setMeta("wallet", JSON.stringify(view));
    return view;
  }

  /** The relay's outage state is the directory's, so BlackArk is alerted once for all lines. */
  private async billingFailed() {
    if (this.meta("down")) return;
    this.setMeta("down", "1");
    await call(this.directory(), "/billing-failed").catch(() => undefined);
  }

  private async billingAnswered() {
    if (!this.meta("down")) return;
    this.setMeta("down", null);
    this.setMeta("oneCallUsed", null);
    await call(this.directory(), "/billing-answered").catch(() => undefined);
  }

  private async balance(): Promise<BalanceView | null> {
    const customerId = this.customer();
    if (!customerId) return null;
    const view = await this.ask({ action: "balance", customerId });
    if (!view) this.log(`line=${this.line()?.name}: balance unreachable`);
    return view;
  }

  // ---- the prepaid balance ---------------------------------------------------------------------

  private forwardTwiml(callId?: string): string {
    const line = this.line() ?? undefined;
    const viaSip =
      callId !== undefined &&
      this.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM via_sip WHERE call = ?",
          callId,
        )
        .toArray()[0]?.n === 1;
    return handOver(
      line,
      this.customer()
        ? `${this.env.PUBLIC_BASE_URL.replace(/\/+$/, "")}${routePrefix(line)}/dialed`
        : undefined,
      viaSip,
    );
  }

  /** The call's time is up: one sentence, then it ends, before a minute nobody can pay. */
  private async cut(callId: string, why: string) {
    this.sql.exec("UPDATE meters SET ending = 1 WHERE call = ?", callId);
    this.toDesk({ type: "call.ending", callId });
    const ok = await this.redirect(
      callId,
      this.outgoing(callId) ? OUT_TIME_UP : TIME_UP,
    );
    this.log(
      `call ${callId} line=${this.line()?.name}: ${why}; ${ok ? "ended" : "END FAILED"}`,
    );
  }

  /** Shortly before a minute ends: set the next one aside, or end the call. */
  private async nextMinute(meter: MeterRow) {
    if (Date.now() - meter.started > MAX_CALL_MS) {
      // Twilio's end-of-call report never came (or the call really is this long).
      await this.cut(meter.call, "longer than the longest call");
      this.sql.exec("DELETE FROM meters WHERE call = ?", meter.call);
      return;
    }
    const rates = this.rates();
    const forwarded = meter.forward ? rates[meter.forward] : 0;
    const out = this.outgoing(meter.call);
    // SignalWire takes no TimeLimit: an outgoing call ends at 15 minutes here (#109).
    if (
      out &&
      this.line()?.provider === "signalwire" &&
      meter.minutes >= SW_OUT_MAX_MINUTES
    ) {
      await this.cut(meter.call, "longest outgoing call reached");
      return;
    }
    // An outgoing call pays its own rate a minute, and no incoming minute.
    const next = out ? rates[out.kind] : rates.incoming + forwarded;
    if (this.available() < next) {
      await this.cut(meter.call, "balance used up");
      return;
    }
    this.sql.exec(
      "UPDATE meters SET reserved = reserved + ?, reserved_forward = reserved_forward + ?, minutes = minutes + 1 WHERE call = ?",
      next,
      forwarded,
      meter.call,
    );
  }

  /** Before a billed call is answered: the TwiML that refuses it, or null once its first minute is set aside. */
  private async admit(
    callId: string,
    forwarded: boolean,
  ): Promise<string | null> {
    const line = this.line() as Line;
    const view = await this.balance();
    // The install hears what blackark.uk said, so a top-up shows in the app with the next call.
    if (view) this.tellDesk(view);
    if (!view) {
      // blackark.uk is not answering: one call on the last balance known, then busy.
      if (!this.wallet() || this.meta("oneCallUsed")) {
        this.log(`call ${callId} line=${line.name}: balance unknown, busy`);
        return BUSY;
      }
      this.setMeta("oneCallUsed", "1");
      this.log(
        `call ${callId} line=${line.name}: blackark.uk not answering; this one call on the last balance known`,
      );
    }
    const rates = this.rates();
    const kind = forwarded && line.fallback ? forwardKind(line.fallback) : null;
    const forwardRate = kind ? rates[kind] : 0;
    const first = rates.incoming + forwardRate;
    if (this.available() < first) {
      this.log(`call ${callId} line=${line.name}: balance used up, busy`);
      return BUSY;
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO meters (call, started, minutes, reserved, reserved_forward, forward, ending) VALUES (?, ?, 1, ?, ?, ?, 0)",
      callId,
      Date.now(),
      first,
      forwardRate,
      kind,
    );
    return null;
  }

  /** Puts a live call through to the line's fallback, first setting that leg's minute aside. */
  private async transfer(callId: string, why: string) {
    const line = this.line();
    if (!line) return;
    if (this.outgoing(callId)) {
      // An outgoing call is never put through to the fallback: it ends.
      const ok = await this.redirect(callId, "<Hangup/>");
      this.log(
        `call ${callId} line=${line.name}: ${why}, outgoing call ${ok ? "hung up" : "HANG-UP FAILED"}`,
      );
      return;
    }
    const meter = this.meter(callId);
    if (this.customer() && meter && !meter.forward && line.fallback) {
      if (meter.ending) return;
      const kind = forwardKind(line.fallback);
      const rate = this.rates()[kind];
      if (this.available() < rate) {
        await this.cut(callId, "balance cannot pay a forwarded minute");
        return;
      }
      this.sql.exec(
        "UPDATE meters SET reserved = reserved + ?, reserved_forward = reserved_forward + ?, forward = ? WHERE call = ?",
        rate,
        rate,
        kind,
        callId,
      );
    }
    const ok = await this.redirect(callId, this.forwardTwiml(callId));
    this.log(
      `call ${callId} line=${line.name}: ${why}, hand-over ${ok ? "sent" : "failed"}`,
    );
  }

  /** Reports a call's parts; `release` lets go of what it set aside once charged or queued. */
  private async charge(callId: string, parts: CallPart[], release: () => void) {
    const customerId = this.customer();
    if (!customerId) {
      release();
      return;
    }
    // blackark.uk takes Twilio's form of call id; another provider's call is named in that form.
    const billedId = await billingCallId(this.line(), callId);
    const view = await this.ask({
      action: "charge",
      customerId,
      callId: billedId,
      parts,
    });
    const name = this.line()?.name;
    if (view) {
      release();
      this.tellDesk(view);
      this.tellCost(callId, view);
      this.log(
        `call ${callId} line=${name} charged ${parts.map((part) => `${part.kind} ${part.seconds}s`).join(", ")}`,
      );
      return;
    }
    this.sql.exec(
      "INSERT INTO unsent (call, parts, first_at, cost) VALUES (?, ?, ?, ?)",
      callId,
      JSON.stringify(parts),
      Date.now(),
      costOf(parts, this.rates()),
    );
    if (!this.meta("retryAt"))
      this.setMeta("retryAt", String(Date.now() + this.retryMs));
    release();
    this.log(`call ${callId} line=${name}: charge not taken yet, will retry`);
  }

  /** One pass over unsent charges; at most 40, as Workers allows 50 outside calls per invocation. */
  private async retryCharges() {
    const customerId = this.customer();
    const rows = this.sql
      .exec<{ id: number; call: string; parts: string; first_at: number }>(
        "SELECT id, call, parts, first_at FROM unsent ORDER BY id LIMIT 40",
      )
      .toArray();
    for (const row of rows) {
      if (Date.now() - row.first_at > GIVE_UP_MS || !customerId) {
        this.log(
          `call ${row.call} line=${this.line()?.name}: CHARGE DROPPED: ${row.parts}`,
        );
        this.sql.exec("DELETE FROM unsent WHERE id = ?", row.id);
        continue;
      }
      const view = await this.ask({
        action: "charge",
        customerId,
        // A row from before v0.1.83 already holds the id in blackark.uk's form.
        callId: CALL_SID.test(row.call)
          ? row.call
          : await billingCallId(this.line(), row.call),
        parts: JSON.parse(row.parts),
      });
      if (!view) return;
      this.sql.exec("DELETE FROM unsent WHERE id = ?", row.id);
      this.tellDesk(view);
      this.tellCost(row.call, view);
    }
  }

  /** Whether the install should hear about a top-up without a call: connected, billed, not "ok". */
  private needsRefresh(): boolean {
    return Boolean(
      this.desk() && this.customer() && this.wallet()?.state !== "ok",
    );
  }

  /** Sets the one alarm to the earliest thing due, or clears it. */
  private async reschedule() {
    const times: number[] = [];
    for (const meter of this.sql
      .exec<MeterRow>("SELECT * FROM meters")
      .toArray()) {
      times.push(
        meter.ending
          ? meter.started + MAX_CALL_MS
          : meter.started + meter.minutes * this.minuteMs - this.marginMs,
      );
    }
    const [unsent] = this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM unsent")
      .toArray();
    if (unsent?.n) {
      const retryAt = Number(this.meta("retryAt") ?? Date.now() + this.retryMs);
      this.setMeta("retryAt", String(retryAt));
      times.push(retryAt);
    } else this.setMeta("retryAt", null);
    if (this.needsRefresh()) {
      const refreshAt = Number(
        this.meta("refreshAt") ?? Date.now() + this.refreshMs,
      );
      this.setMeta("refreshAt", String(refreshAt));
      times.push(refreshAt);
    } else this.setMeta("refreshAt", null);
    const bye = this.telnyx.nextBye();
    if (bye !== null) times.push(bye);
    for (const opened of this.idleMediaOpenedAt())
      times.push(opened + this.idleMediaMs);
    const swEnd = this.nextSwEnd();
    if (swEnd !== null) times.push(swEnd);
    if (times.length === 0) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(Math.min(...times));
  }

  async alarm() {
    const now = Date.now();
    for (const meter of this.sql
      .exec<MeterRow>("SELECT * FROM meters")
      .toArray()) {
      if (meter.ending) {
        if (now - meter.started > MAX_CALL_MS)
          this.sql.exec("DELETE FROM meters WHERE call = ?", meter.call);
        continue;
      }
      const due = meter.started + meter.minutes * this.minuteMs - this.marginMs;
      if (due <= now) await this.nextMinute(meter);
    }
    if (Number(this.meta("retryAt") ?? Infinity) <= now) {
      this.setMeta("retryAt", String(now + this.retryMs));
      await this.retryCharges();
    }
    if (Number(this.meta("refreshAt") ?? Infinity) <= now) {
      this.setMeta("refreshAt", null);
      if (this.needsRefresh()) {
        const view = await this.balance();
        if (view) this.tellDesk(view);
      }
    }
    await this.telnyx.hangUpDue(
      now,
      Math.min(TELNYX_BYE_RETRY_MS, this.byeMs()),
    );
    await this.swEndsDue(now);
    this.closeIdleMedia(now);
    await this.reschedule();
  }

  /**
   * When each call audio socket that has started no call was opened (Security Engineer, #109). The
   * address of a line's audio socket can be opened by anyone; only the one-time key in its start
   * message ties it to a call. One that never sends it is closed, so they cannot pile up on a line.
   */
  private idleMediaOpenedAt(): number[] {
    const opened: number[] = [];
    for (const socket of this.state.getWebSockets("twilio")) {
      const attachment = socket.deserializeAttachment() as
        | TwilioAttachment
        | VonageAttachment
        | null;
      if (attachment && !attachment.callId && !attachment.ended)
        opened.push(attachment.openedAt ?? 0);
    }
    return opened;
  }

  /**
   * Closes call audio sockets that started no call in time. There is no cap on how many may wait: a
   * cap would let a stranger push out a call's own socket in the moment before it starts (re-check,
   * L-b). A socket closed here is marked ended first, so it never counts again (L-c).
   */
  private closeIdleMedia(now: number) {
    for (const socket of this.state.getWebSockets("twilio")) {
      const attachment = socket.deserializeAttachment() as
        | TwilioAttachment
        | VonageAttachment
        | null;
      if (!attachment || attachment.callId || attachment.ended) continue;
      if (now - (attachment.openedAt ?? 0) < this.idleMediaMs) continue;
      socket.serializeAttachment({ ...attachment, ended: true });
      try {
        socket.close(1008, "No call started on this socket.");
      } catch {
        // Already closed.
      }
    }
  }

  // ---- requests from the Worker ----------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const header = request.headers.get(LINE_HEADER);
    if (header) this.setMeta("line", header);
    const line = this.line();
    if (path.startsWith("/plivo/")) {
      // Plivo's own requests: taken whole there, but for an accepted stream (#109).
      const plivo = await this.plivoFetch(path, request, line);
      if (plivo) return plivo;
    }
    switch (path) {
      case "/desk":
        return this.acceptDesk();
      case "/media":
      case "/plivo/media": {
        const { client, server } = this.platform.socketPair();
        this.state.acceptWebSocket(server, ["twilio"]);
        server.serializeAttachment({
          kind: "twilio",
          telnyx:
            new URL(request.url).searchParams.get("provider") === "telnyx",
          ...(path === "/plivo/media" ? { plivo: true } : {}),
          openedAt: Date.now(),
        } satisfies TwilioAttachment);
        await this.reschedule();
        return this.platform.upgraded(client);
      }
      case "/media-vonage": {
        const { client, server } = this.platform.socketPair();
        this.state.acceptWebSocket(server, ["twilio"]);
        server.serializeAttachment({
          kind: "vonage",
          openedAt: Date.now(),
        } satisfies VonageAttachment);
        await this.reschedule();
        return this.platform.upgraded(client);
      }
      case "/forget":
        for (const desk of this.state.getWebSockets("desk"))
          desk.close(1008, "This line was removed.");
        this.setMeta("line", null);
        await this.reschedule();
        return Response.json({ ok: true });
      case "/update":
        await this.reschedule();
        return Response.json({ ok: true });
      case "/busy":
        return Response.json({ busy: this.hasLiveCall() });
      case "/telnyx-sorry":
        // The object that keeps Telnyx calls to a number that is no line (T3): no line of its own.
        await this.telnyx.sorry(
          (await request.json()) as TelnyxEvent,
          this.byeMs(),
        );
        await this.reschedule();
        return Response.json({ ok: true });
    }
    if (!line) return new Response("Not found.", { status: 404 });
    const form = (await request.json()) as Record<string, string>;
    let answer: Response;
    if (path === "/telnyx")
      answer = await this.onTelnyx(form as unknown as TelnyxEvent, line);
    else if (path === "/voice") answer = await this.voice(form, line);
    else if (path === "/status") answer = await this.status(form);
    else if (path === "/dialed") answer = await this.dialed(form, line);
    else if (path === "/next") answer = await this.next(form, line);
    else if (
      path === "/vonage-answer" ||
      path === "/vonage-event" ||
      path === "/vonage-dialed"
    )
      answer = await this.onVonage(path, form as unknown as VonageSigned, line);
    else answer = new Response("Not found.", { status: 404 });
    await this.reschedule();
    return answer;
  }

  /**
   * Whether this line has a call that is not over (Security Engineer, #109): a call answered and
   * waiting for its audio, a metered call, an outgoing call, an open audio stream, or a Telnyx call
   * not yet hung up. A line's provider is not changed under such a call: its later webhooks would
   * come on the old provider's routes and be refused, and it would never be charged or cut.
   */
  private hasLiveCall(): boolean {
    const now = Date.now();
    const count = (query: string, ...bindings: unknown[]) =>
      Number(
        this.sql.exec<{ n: number }>(query, ...bindings).toArray()[0]?.n ?? 0,
      );
    if (
      count("SELECT COUNT(*) AS n FROM pending WHERE at >= ?", now - PENDING_MS)
    )
      return true;
    if (count("SELECT COUNT(*) AS n FROM meters")) return true;
    if (count("SELECT COUNT(*) AS n FROM outgoing WHERE live = 1")) return true;
    if (
      count(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'telnyx_calls'",
      ) &&
      count(
        "SELECT COUNT(*) AS n FROM telnyx_calls WHERE ended = 0 AND at >= ?",
        now - MAX_CALL_MS,
      )
    )
      return true;
    // Only a socket a call has started on counts: anyone can open one on a line (re-check, L-a).
    return this.state.getWebSockets("twilio").some((socket) => {
      const attachment = socket.deserializeAttachment() as {
        callId?: string;
        ended?: boolean;
      } | null;
      return Boolean(attachment?.callId && !attachment.ended);
    });
  }

  /** Whether a call's audio socket has started on this line. */
  private hasMedia(callId: string): boolean {
    return this.state.getWebSockets("twilio").some((socket) => {
      const attachment = socket.deserializeAttachment() as {
        callId?: string;
      } | null;
      return attachment?.callId === callId;
    });
  }

  /** How long a last sentence may run before its call is hung up regardless (Telnyx, #109). */
  private byeMs(): number {
    return Math.round(this.marginMs * 0.75);
  }

  /**
   * A Telnyx webhook the Worker verified (#109), as the Twilio requests this object already takes:
   * a new call is `/voice`, its end `/status`, a forwarded leg's end `/dialed`. The TwiML they
   * answer is carried out by Telnyx's commands. A repeated webhook is dropped.
   */
  private async onTelnyx(event: TelnyxEvent, line: Line): Promise<Response> {
    const done = new Response(null, { status: 200 });
    const ccid = String(event.payload?.call_control_id ?? "");
    const id = String(event.id);
    if (!ccid || !this.telnyx.firstTime(id)) return done;
    try {
      await this.onTelnyxEvent(event, line, ccid);
      // Handled only now (T1 d): a webhook whose handling stopped half-way is taken again.
      this.telnyx.handled(id);
    } finally {
      this.telnyx.release(id);
    }
    return done;
  }

  private async onTelnyxEvent(event: TelnyxEvent, line: Line, ccid: string) {
    const payload = event.payload ?? {};
    const state = decodeState(payload.client_state);
    if (event.type === "call.initiated" && payload.direction === "incoming") {
      const callId = await telnyxCallId(ccid);
      this.telnyx.remember(callId, ccid);
      const answer = await this.voice(
        { CallSid: callId, From: payload.from ?? "", To: payload.to ?? "" },
        line,
      );
      await this.telnyx.apply(
        callId,
        await answer.text(),
        line,
        "initial",
        this.byeMs(),
      );
      return;
    }
    // A leg the relay put a call through to: only for a call of this line.
    if (state.fwd) {
      if (!this.telnyx.has(state.fwd)) return;
      if (event.type === "call.answered" || event.type === "call.bridged")
        await this.telnyxLegCharge(
          state.fwd,
          this.telnyx.legAnswered(state.fwd, event.at),
          line,
        );
      if (event.type === "call.hangup") {
        const seconds = this.telnyx.legEnded(state.fwd, event.at);
        if (seconds === null) return;
        await this.telnyxLegCharge(state.fwd, seconds, line);
        // As Twilio's <Dial>: when the forwarded leg ends, so does the call.
        await this.redirect(state.fwd, "<Hangup/>");
      }
      return;
    }
    const callId = await telnyxCallId(ccid);
    if (!this.telnyx.has(callId)) {
      // An outgoing call's answer or end can come before dial() has stored it (T1 c).
      this.telnyx.early(ccid, event.type, event.at, payload.hangup_cause);
      return;
    }
    if (event.type === "call.answered") {
      const { next, late } = this.telnyx.answered(callId, event.at);
      if (next)
        await this.telnyx.apply(callId, next, line, "answered", this.byeMs());
      // An answer after the hang-up: the call is charged now (T1 b).
      await this.telnyxEnded(callId, late);
    } else if (event.type === "call.bridged") {
      // The caller's own leg reports the bridge to the fallback: the forwarded leg's answer (T1 a).
      if (this.telnyx.forwarded(callId))
        await this.telnyxLegCharge(
          callId,
          this.telnyx.legAnswered(callId, event.at),
          line,
        );
    } else if (event.type === "call.hangup") {
      await this.telnyxEnded(
        callId,
        this.telnyx.ended(callId, event.at, payload.hangup_cause),
      );
    } else if (
      event.type === "streaming.stopped" ||
      event.type === "streaming.failed"
    ) {
      // What TwiML would do after <Connect>: hang up, or the fallback for a line nobody pays for.
      const after = this.telnyx.takeAfter(callId);
      if (after)
        await this.telnyx.apply(callId, after, line, "redirect", this.byeMs());
    }
  }

  /** A Telnyx call's end, as Twilio's status callback: charged when answered. */
  private async telnyxEnded(callId: string, ended: Ended | null) {
    if (ended)
      await this.status({
        CallSid: callId,
        CallStatus: ended.status,
        CallDuration: String(ended.duration),
      });
  }

  /** A Telnyx forwarded leg's seconds, as Twilio's <Dial action>: charged at its number's rate. */
  private async telnyxLegCharge(callId: string, seconds: number, line: Line) {
    if (seconds > 0)
      await this.dialed(
        { CallSid: callId, DialCallDuration: String(seconds) },
        line,
      );
  }

  private acceptDesk(): Response {
    const line = this.line() as Line;
    const { client, server } = this.platform.socketPair();
    for (const older of this.state.getWebSockets("desk"))
      older.close(4000, "replaced by a newer connection for this line");
    this.state.acceptWebSocket(server, ["desk"]);
    server.serializeAttachment({ kind: "desk" } satisfies DeskAttachment);
    server.send(
      JSON.stringify({ type: "hello", line: line.name, number: line.number }),
    );
    if (!line.customerId) server.send(JSON.stringify(UNBILLED_MESSAGE));
    this.tellUntold();
    this.log(`line=${line.name}: install connected`);
    void (async () => {
      const view = await this.balance();
      if (view && this.desk() === server) this.tellDesk(view);
      await this.reschedule();
    })();
    return this.platform.upgraded(client);
  }

  private async voice(form: Record<string, string>, line: Line) {
    const callId = form.CallSid ?? "";
    if (!validCallId(line, callId)) return twiml(SORRY);
    const now = Date.now();
    this.sql.exec("DELETE FROM pending WHERE at < ?", now - PENDING_MS);
    this.sql.exec("DELETE FROM via_sip WHERE at < ?", now - DAY_MS);
    if (isSipAddress(form.From)) {
      this.sql.exec(
        "INSERT OR REPLACE INTO via_sip (call, at) VALUES (?, ?)",
        callId,
        now,
      );
    } else {
      this.sql.exec("DELETE FROM via_sip WHERE call = ?", callId);
    }
    const connected = Boolean(this.desk());
    if (this.customer()) {
      const refused = await this.admit(callId, !connected);
      if (refused) return twiml(refused);
    }
    if (!connected) {
      this.log(
        `call ${callId} line=${line.name}: install not connected, handed over`,
      );
      return twiml(this.forwardTwiml(callId));
    }
    const key = randomKey();
    this.sql.exec(
      "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
      await sha256HexWeb(key),
      callId,
      now,
    );
    const host = new URL(this.env.PUBLIC_BASE_URL).host;
    // A SIP caller's number is the one in its address.
    const caller = lineNumberFromAddress(form.From ?? "");
    const from = E164.test(caller) ? caller : "";
    return twiml(
      // A billed call is put through only by `transfer`, which first sets the leg's minute aside.
      `<Connect><Stream url="wss://${xml(host)}${routePrefix(line)}/media/${xml(line.name)}"><Parameter name="key" value="${xml(key)}"/><Parameter name="from" value="${xml(from)}"/></Stream></Connect>${this.customer() ? "<Hangup/>" : this.forwardTwiml(callId)}`,
    );
  }

  private async status(form: Record<string, string>) {
    const callId = form.CallSid ?? "";
    if (!validCallId(this.line(), callId))
      return new Response(null, { status: 204 });
    const status = form.CallStatus ?? "";
    const duration = seconds(form.CallDuration);
    // The call ended: a SignalWire hang-up still to be sent is not needed (S1).
    if (ENDED.includes(status)) {
      this.sql.exec("DELETE FROM sw_ends WHERE call = ?", callId);
      // Nor is its audio key: a call that has ended is not streamed (and no longer keeps the line busy).
      this.sql.exec("DELETE FROM pending WHERE call = ?", callId);
    }
    this.toDesk({ type: "call.status", callId, status, duration });
    const release = () =>
      this.sql.exec("DELETE FROM meters WHERE call = ?", callId);
    const out = this.outgoing(callId);
    if (out && ENDED.includes(status))
      this.sql.exec("UPDATE outgoing SET live = 0 WHERE call = ?", callId);
    if (out && status === "completed" && duration > 0) {
      this.sql.exec("UPDATE meters SET ending = 1 WHERE call = ?", callId);
      await this.charge(
        callId,
        [{ kind: out.kind, seconds: duration }],
        release,
      );
    } else if (out) {
      if (ENDED.includes(status)) release();
    } else if (status === "completed" && duration > 0) {
      // Ended: no more minutes; what it set aside stays until the charge is taken or queued.
      this.sql.exec("UPDATE meters SET ending = 1 WHERE call = ?", callId);
      await this.charge(
        callId,
        [{ kind: "incoming", seconds: duration }],
        release,
      );
    } else if (ENDED.includes(status)) release();
    return new Response(null, { status: 204 });
  }

  private async dialed(form: Record<string, string>, line: Line) {
    // Twilio reports here when a forwarded leg ends (only billed lines dial with this action).
    const callId = form.CallSid ?? "";
    const duration = seconds(form.DialCallDuration);
    if (line.fallback && validCallId(line, callId) && duration > 0) {
      this.sql.exec("UPDATE meters SET forward = NULL WHERE call = ?", callId);
      await this.charge(
        callId,
        [{ kind: forwardKind(line.fallback), seconds: duration }],
        () =>
          // The forwarded leg is charged: what was set aside for it is no longer held.
          this.sql.exec(
            "UPDATE meters SET reserved = reserved - reserved_forward, reserved_forward = 0 WHERE call = ?",
            callId,
          ),
      );
    }
    return twiml("<Hangup/>");
  }

  // ---- Plivo (#109, 16 Dec 2026) -----------------------------------------------------------------
  //
  // A Plivo line keeps every rule above: the same admission, minutes, charges and messages to the
  // install. What differs is Plivo's: its XML, its stream's frames (`./plivo.ts`), and that Plivo's
  // API acts on a call by fetching new XML from a URL rather than taking it inline.

  private isPlivo(): boolean {
    return this.line()?.provider === "plivo";
  }

  private plivoReady(): boolean {
    return (
      PLIVO_AUTH_ID.test(this.env.PLIVO_AUTH_ID ?? "") &&
      Boolean(this.env.PLIVO_AUTH_TOKEN?.trim())
    );
  }

  private plivoBase(): string {
    return this.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
  }

  /** The id the install sees for one of this line's Plivo calls, by Plivo's call UUID. */
  private plivoCallOf(uuid: string): string | undefined {
    return this.sql
      .exec<{ call: string }>(
        "SELECT call FROM plivo_calls WHERE uuid = ?",
        uuid.toLowerCase(),
      )
      .toArray()[0]?.call;
  }

  /** Callbacks being acted on now, so that one Plivo sends twice at once is acted on once. */
  private plivoBusy = new Set<string>();

  /**
   * Acts on a callback Plivo may send again, once: it is marked done only after `act` has run, so
   * the charge in it is taken or queued first, and a throw before then lets Plivo's retry through
   * (Security Engineer, P3).
   */
  private async plivoOnce(key: string, act: () => Promise<unknown>) {
    const [seen] = this.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM plivo_done WHERE key = ?",
        key,
      )
      .toArray();
    if ((seen?.n ?? 0) > 0 || this.plivoBusy.has(key)) return;
    this.plivoBusy.add(key);
    try {
      await act();
      this.sql.exec(
        "INSERT OR IGNORE INTO plivo_done (key, at) VALUES (?, ?)",
        key,
        Date.now(),
      );
    } finally {
      this.plivoBusy.delete(key);
    }
  }

  /**
   * Plivo's requests, as the Worker passes them on once Plivo's signature holds. Each nonce is taken
   * once (Security Engineer, P2): a request whose nonce this line has seen is refused, and one whose
   * handling throws gives its nonce back, for Plivo's retry. A stream is only for a Plivo line; an
   * accepted one is null, and goes on to be upgraded.
   */
  private async plivoFetch(
    path: string,
    request: Request,
    line: Line | null,
  ): Promise<Response | null> {
    const nonce = request.headers.get(PLIVO_NONCE_HEADER) ?? "";
    if (path === "/plivo/media" && line?.provider !== "plivo")
      return new Response("Not found.", { status: 404 });
    const now = Date.now();
    this.sql.exec("DELETE FROM plivo_nonces WHERE at < ?", now - 2 * DAY_MS);
    const [seen] = this.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM plivo_nonces WHERE nonce = ?",
        nonce,
      )
      .toArray();
    if (!nonce || (seen?.n ?? 0) > 0) {
      this.log(`line=${line?.name}: Plivo request refused, its nonce was used`);
      return new Response("Forbidden", { status: 403 });
    }
    this.sql.exec(
      "INSERT INTO plivo_nonces (nonce, at) VALUES (?, ?)",
      nonce,
      now,
    );
    if (path === "/plivo/media") return null;
    // Plivo's next XML for a line this object has not seen a call on: nothing but a hang-up.
    if (!line)
      return path.startsWith("/plivo/next/")
        ? plivoXml("<Hangup/>")
        : new Response("Not found.", { status: 404 });
    try {
      const form = (await request.json()) as Record<string, string>;
      const answer = await this.plivoWebhook(path, form, line);
      await this.reschedule();
      return answer;
    } catch (error) {
      this.sql.exec("DELETE FROM plivo_nonces WHERE nonce = ?", nonce);
      throw error;
    }
  }

  /** The caller put through to the line's fallback; when billed, Plivo reports the leg's seconds. */
  private plivoForward(): string {
    const line = this.line();
    return plivoHandOver(
      line?.fallback,
      this.customer() && line
        ? `${this.plivoBase()}/plivo/dialed/${line.name}`
        : undefined,
      this.env.PLIVO_AUDIO_URL,
    );
  }

  /**
   * What `redirect` does on Twilio, through Plivo's API: a hang-up ends the call; anything else
   * (the hand-over, the time-up sentences) tells Plivo to fetch the call's next XML from this relay.
   * An outgoing call Plivo has not connected yet is cancelled by its request.
   */
  private async plivoRedirect(callId: string, body: string): Promise<boolean> {
    const line = this.line();
    const row = this.sql
      .exec<{ uuid: string | null; request: string | null }>(
        "SELECT uuid, request FROM plivo_calls WHERE call = ?",
        callId,
      )
      .toArray()[0];
    if (!line || !row || !this.plivoReady()) return false;
    const id = this.env.PLIVO_AUTH_ID as string;
    const token = this.env.PLIVO_AUTH_TOKEN as string;
    const next =
      body === TIME_UP
        ? "time-up"
        : body === OUT_TIME_UP
          ? "out-time-up"
          : "forward";
    const request = !row.uuid
      ? row.request
        ? plivoHangupRequest(id, token, row.request, true)
        : null
      : body === "<Hangup/>"
        ? plivoHangupRequest(id, token, row.uuid)
        : plivoTransferRequest(
            id,
            token,
            row.uuid,
            `${this.plivoBase()}/plivo/next/${next}/${line.name}`,
          );
    if (!request) return false;
    const response = await this.platform
      .fetch(request.url, request.init)
      .catch(() => null);
    return Boolean(response?.ok);
  }

  /** Places an outgoing call through Plivo's Call API; the id the install sees, or "". */
  private async plivoPlace(line: Line, to: string): Promise<string> {
    const base = this.plivoBase();
    const request = plivoDialRequest(
      this.env.PLIVO_AUTH_ID as string,
      this.env.PLIVO_AUTH_TOKEN as string,
      {
        from: line.number,
        to,
        answerUrl: `${base}/plivo/answer`,
        hangupUrl: `${base}/plivo/hangup`,
        ringSeconds: OUT_RING_SECONDS,
        maxSeconds: OUT_MAX_SECONDS,
      },
    );
    const response = await this.platform
      .fetch(request.url, request.init)
      .catch(() => null);
    const uuid = response?.ok
      ? String(
          (
            (await response.json().catch(() => null)) as {
              request_uuid?: unknown;
            } | null
          )?.request_uuid ?? "",
        ).toLowerCase()
      : "";
    const sid = await plivoCallId(uuid);
    if (!CALL_SID.test(sid)) return "";
    this.sql.exec(
      "INSERT OR REPLACE INTO plivo_calls (call, uuid, request, at) VALUES (?, NULL, ?, ?)",
      sid,
      uuid,
      Date.now(),
    );
    return sid;
  }

  /** Plivo's webhooks for this line, signature already checked by the Worker. */
  private async plivoWebhook(
    path: string,
    form: Record<string, string>,
    line: Line,
  ): Promise<Response> {
    const ok = () => new Response("", { status: 200 });
    if (line.provider !== "plivo")
      return path === "/plivo/hangup" || path === "/plivo/dialed"
        ? ok()
        : plivoXml("<Hangup/>");
    if (path === "/plivo/answer") return this.plivoAnswer(form, line);
    if (path === "/plivo/hangup") {
      // An outgoing call is known by its request until answered; after, by its call UUID too.
      const callId =
        (form.Direction === "outbound"
          ? await plivoCallId(plivoRequestOf(form))
          : "") || this.plivoCallOf(form.CallUUID ?? "");
      const known =
        callId &&
        this.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM plivo_calls WHERE call = ?",
            callId,
          )
          .toArray()[0]?.n === 1;
      if (known)
        await this.plivoOnce(`hangup:${callId}`, () =>
          this.status({
            CallSid: callId,
            CallStatus: plivoStatus(form.CallStatus),
            CallDuration: form.Duration ?? "0",
          }),
        );
      return ok();
    }
    if (path === "/plivo/dialed") {
      // Only the forwarded leg's end carries its seconds; each leg is its own (P3).
      const callId = this.plivoCallOf(form.DialALegUUID ?? "");
      const leg = (form.DialBLegUUID ?? "").toLowerCase();
      if (form.DialAction === "hangup" && callId)
        await this.plivoOnce(
          `dialed:${PLIVO_UUID.test(leg) ? leg : callId}`,
          () =>
            this.dialed(
              {
                CallSid: callId,
                DialCallDuration: form.DialBLegDuration ?? "0",
              },
              line,
            ),
        );
      return ok();
    }
    // The next XML Plivo was told to fetch: only for one of this line's own calls.
    const callId = this.plivoCallOf(form.CallUUID ?? "");
    if (!callId) return plivoXml("<Hangup/>");
    const audio = this.env.PLIVO_AUDIO_URL;
    const meter = this.meter(callId);
    // What is left of the minute paid for: the time-up is hung up within it (P1).
    const left = meter
      ? meter.started + meter.minutes * this.minuteMs - Date.now()
      : 0;
    if (path === "/plivo/next/time-up")
      return plivoXml(plivoTimeUp("time-up", audio, left));
    if (path === "/plivo/next/out-time-up")
      return plivoXml(plivoTimeUp("out-time-up", audio, left));
    // A hand-over fetched late never brings a call back once its time is up (P1); a billed call
    // with no meter has none left.
    const over = this.customer() !== null && (!meter || meter.ending === 1);
    if (path === "/plivo/next/forward" && !this.outgoing(callId) && !over)
      return plivoXml(this.plivoForward());
    return plivoXml("<Hangup/>");
  }

  /** Plivo asks what an answered call does: the same rules as Twilio's `voice`, in Plivo's XML. */
  private async plivoAnswer(form: Record<string, string>, line: Line) {
    const now = Date.now();
    this.sql.exec("DELETE FROM pending WHERE at < ?", now - PENDING_MS);
    this.sql.exec("DELETE FROM plivo_calls WHERE at < ?", now - DAY_MS);
    this.sql.exec("DELETE FROM plivo_done WHERE at < ?", now - DAY_MS);
    const uuid = (form.CallUUID ?? "").toLowerCase();
    const host = new URL(this.env.PUBLIC_BASE_URL).host;
    const streamUrl = `wss://${host}/plivo/media/${line.name}`;
    if (form.Direction === "outbound") {
      // An outgoing call this line placed, now answered: its audio to the install, then it ends.
      const callId = await plivoCallId(plivoRequestOf(form));
      const out = callId ? this.outgoing(callId) : undefined;
      const [row] = this.sql
        .exec<{ uuid: string | null }>(
          "SELECT uuid FROM plivo_calls WHERE call = ?",
          callId,
        )
        .toArray();
      // Answered once already: neither reset nor given a second stream (P2).
      if (!out?.live || row?.uuid) return plivoXml("<Hangup/>");
      if (!PLIVO_UUID.test(uuid)) {
        // Refused: its place and its first minute are given back at once (P4).
        this.sql.exec("UPDATE outgoing SET live = 0 WHERE call = ?", callId);
        this.sql.exec("DELETE FROM meters WHERE call = ?", callId);
        this.log(`call ${callId} line=${line.name}: outgoing answer refused`);
        return plivoXml("<Hangup/>");
      }
      this.sql.exec(
        "UPDATE plivo_calls SET uuid = ? WHERE call = ?",
        uuid,
        callId,
      );
      const key = plivoKey();
      this.sql.exec(
        "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
        await sha256HexWeb(key),
        callId,
        now,
      );
      return plivoXml(`${plivoStream(streamUrl, key, "")}<Hangup/>`);
    }
    const callId = await plivoCallId(uuid);
    if (!callId) return plivoXml(plivoSay("sorry", this.env.PLIVO_AUDIO_URL));
    // A call this line has answered already is neither reset nor admitted again (P2).
    const [seen] = this.sql
      .exec<{ n: number }>(
        "SELECT (SELECT COUNT(*) FROM plivo_calls WHERE call = ?) + (SELECT COUNT(*) FROM meters WHERE call = ?) AS n",
        callId,
        callId,
      )
      .toArray();
    if ((seen?.n ?? 0) > 0) {
      // Plivo asking again before the audio connected (it did not get the first answer): the same
      // stream with a new key, the first key withdrawn; the call is not admitted or reset again.
      // A request seen before is already refused by its nonce, so this is never a replay.
      const meter = this.meter(callId);
      const [first] = this.sql
        .exec<{ at: number }>(
          "SELECT at FROM plivo_calls WHERE call = ?",
          callId,
        )
        .toArray();
      // Only soon after the first answer, and never for a call whose time is up (re-check, L-e).
      if (
        meter &&
        !meter.ending &&
        first &&
        now - first.at < PENDING_MS &&
        !this.hasMedia(callId) &&
        this.desk()
      ) {
        this.sql.exec("DELETE FROM pending WHERE call = ?", callId);
        const key = plivoKey();
        this.sql.exec(
          "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
          await sha256HexWeb(key),
          callId,
          now,
        );
        this.log(
          `call ${callId} line=${line.name}: answered again, same stream`,
        );
        return plivoXml(
          `${plivoStream(streamUrl, key, plivoNumber(form.From))}<Hangup/>`,
        );
      }
      this.log(`call ${callId} line=${line.name}: answered already, hung up`);
      return plivoXml("<Hangup/>");
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO plivo_calls (call, uuid, request, at) VALUES (?, ?, NULL, ?)",
      callId,
      uuid,
      now,
    );
    const connected = Boolean(this.desk());
    if (this.customer()) {
      const refused = await this.admit(callId, !connected);
      if (refused) return plivoXml(PLIVO_BUSY);
    }
    if (!connected) {
      this.log(
        `call ${callId} line=${line.name}: install not connected, handed over`,
      );
      return plivoXml(this.plivoForward());
    }
    const key = plivoKey();
    this.sql.exec(
      "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
      await sha256HexWeb(key),
      callId,
      now,
    );
    // A billed call is put through only by `transfer`, which first sets the leg's minute aside.
    return plivoXml(
      `${plivoStream(streamUrl, key, plivoNumber(form.From))}${this.customer() ? "<Hangup/>" : this.plivoForward()}`,
    );
  }

  // ---- Vonage (#109) ---------------------------------------------------------------------------

  /** Vonage's uuid for a call the line answered or placed, by the relay's id. */
  private uuidOf(callId: string): string {
    return this.vonageCall(callId)?.uuid ?? "";
  }

  /** A Vonage call of this line: its uuid, and the API base its answer webhook named (M3). */
  private vonageCall(callId: string): { uuid: string; region: string } | null {
    return (
      this.sql
        .exec<{ uuid: string; region: string }>(
          "SELECT uuid, region FROM vonage_calls WHERE call = ?",
          callId,
        )
        .toArray()[0] ?? null
    );
  }

  private async rememberVonage(
    callId: string,
    uuid: string,
    conversation: unknown,
    regionUrl?: unknown,
  ) {
    const now = Date.now();
    this.sql.exec("DELETE FROM vonage_calls WHERE at < ?", now - DAY_MS);
    this.sql.exec(
      "INSERT OR REPLACE INTO vonage_calls (call, uuid, conversation, region, at) VALUES (?, ?, ?, ?, ?)",
      callId,
      uuid.toLowerCase(),
      typeof conversation === "string" ? conversation.slice(0, 80) : "",
      vonageApiBase(regionUrl),
      now,
    );
  }

  /**
   * True the first time a webhook token's `jti` is seen (Security Engineer, L1): a repeat is refused.
   * Kept for the whole window in which the token's `iat` is taken.
   */
  private vonageFirst(jti: unknown): boolean {
    if (typeof jti !== "string" || !jti) return false;
    const now = Date.now();
    this.sql.exec("DELETE FROM vonage_seen WHERE at < ?", now - VONAGE_JTI_MS);
    const [seen] = this.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM vonage_seen WHERE jti = ?",
        jti,
      )
      .toArray();
    if ((seen?.n ?? 0) > 0) return false;
    this.sql.exec("INSERT INTO vonage_seen (jti, at) VALUES (?, ?)", jti, now);
    return true;
  }

  /** A webhook the Worker verified: Vonage's body, its token's id and, for a forwarded leg, its key. */
  private async onVonage(
    path: string,
    signed: VonageSigned,
    line: Line,
  ): Promise<Response> {
    const body = signed.event ?? {};
    if (!this.vonageFirst(signed.jti))
      return new Response("Forbidden", { status: 403 });
    try {
      if (path === "/vonage-answer") return await this.vonageAnswer(body, line);
      if (path === "/vonage-event") return await this.vonageEvent(body);
      return await this.vonageDialed(body, String(signed.leg ?? ""), line);
    } catch (error) {
      // Not handled: Vonage's retry of this webhook must get through, so its token is let go.
      this.sql.exec("DELETE FROM vonage_seen WHERE jti = ?", signed.jti);
      throw error;
    }
  }

  /**
   * The hand-over as an NCCO: the line's fallback. When billed, its leg reports to its own route,
   * `/vonage/dialed/<key>`, under a key made for this call: Vonage may move the leg into another
   * conversation, so it is tied to its call by the key, not by the conversation (H1).
   */
  private async vonageForward(callId?: string): Promise<Ncco> {
    const line = this.line();
    if (!line) return [talk(sayOf(SORRY))];
    let eventUrl: string | undefined;
    if (this.customer() && callId) {
      const key = randomKey();
      const now = Date.now();
      this.sql.exec("DELETE FROM vonage_legs WHERE at < ?", now - DAY_MS);
      this.sql.exec(
        "INSERT INTO vonage_legs (key, call, leg, charged, ended, at) VALUES (?, ?, '', 0, 0, ?)",
        await sha256HexWeb(key),
        callId,
        now,
      );
      eventUrl = `${this.env.PUBLIC_BASE_URL.replace(/\/+$/, "")}/vonage/dialed/${key}`;
    }
    return forwardNcco(line, sayOf(SORRY), eventUrl);
  }

  /** Signs and sends a request to Vonage's API; Vonage's answer, or null. */
  private async vonageApi(
    build: (jwt: string) => { url: string; init: RequestInit } | null,
  ): Promise<Response | null> {
    const config = vonageConfig(this.env);
    if (!config) return null;
    const jwt = await vonageAppJwt(
      config.applicationId,
      config.privateKey,
    ).catch(() => null);
    if (!jwt) {
      this.log(`line=${this.line()?.name}: VONAGE_PRIVATE_KEY is not usable`);
      return null;
    }
    const request = build(jwt);
    if (!request) return null;
    return this.platform.fetch(request.url, request.init).catch(() => null);
  }

  /**
   * What `redirect` asks of a Twilio call, done to a Vonage call: a hang-up, or a transfer to a new
   * NCCO (the Greek sentence, then the end; or the line's fallback). Anything else is refused. Once
   * Vonage takes it, the call has left the install: its media socket is closed here and the install
   * hears `call.end`, as after Twilio's "stop" (M2). A hang-up or the end of its time also hangs up
   * the leg it was put through to, if any (M2).
   */
  private async vonageRedirect(callId: string, body: string): Promise<boolean> {
    const call = this.vonageCall(callId);
    if (!call) return false;
    let change: Record<string, unknown> | null = null;
    const transfer = (ncco: Ncco) => ({
      action: "transfer",
      destination: { type: "ncco", ncco },
    });
    const ending =
      body === "<Hangup/>" ||
      body === TIME_UP ||
      body === OUT_TIME_UP ||
      body === SORRY;
    if (body === "<Hangup/>") change = { action: "hangup" };
    else if (ending) change = transfer([talk(sayOf(body))]);
    else if (body === this.forwardTwiml(callId))
      change = transfer(await this.vonageForward(callId));
    if (!change) {
      this.log(
        `call ${callId} line=${this.line()?.name}: no Vonage equivalent`,
      );
      return false;
    }
    const sent = change;
    const ok = vonageAccepted(
      await this.vonageApi((jwt) =>
        modifyRequest(jwt, call.uuid, sent, call.region),
      ),
    );
    if (ok) this.vonageLeft(callId);
    if (ending) await this.vonageEndLegs(callId, call.region);
    return ok;
  }

  /** The call's media socket, closed by the relay once Vonage has taken the call elsewhere. */
  private vonageLeft(callId: string) {
    const socket = this.twilioSocket(callId);
    const attachment = socket?.deserializeAttachment() as
      | VonageAttachment
      | undefined;
    if (!socket || attachment?.kind !== "vonage") return;
    this.endCall(socket, "Vonage took the call from the install");
    try {
      socket.close(1000, "call moved");
    } catch {}
  }

  /** Hangs up every leg a call was put through to; one that reports later is hung up then. */
  private async vonageEndLegs(callId: string, region: string) {
    this.sql.exec(
      "UPDATE vonage_legs SET ended = 1 WHERE call = ? AND ended = 0",
      callId,
    );
    const legs = this.sql
      .exec<{ key: string; leg: string }>(
        "SELECT key, leg FROM vonage_legs WHERE call = ? AND ended = 1 AND leg != ''",
        callId,
      )
      .toArray();
    for (const leg of legs) await this.vonageHangLeg(leg, region, callId);
  }

  private async vonageHangLeg(
    leg: { key: string; leg: string },
    region: string,
    callId: string,
  ) {
    this.sql.exec("UPDATE vonage_legs SET ended = 2 WHERE key = ?", leg.key);
    const ok = vonageAccepted(
      await this.vonageApi((jwt) =>
        modifyRequest(jwt, leg.leg, { action: "hangup" }, region),
      ),
    );
    this.log(
      `call ${callId} line=${this.line()?.name}: forwarded leg ${ok ? "hung up" : "HANG-UP FAILED"}`,
    );
  }

  /** Vonage's answer webhook: the NCCO for the call, under the same rules as Twilio's `voice`. */
  private async vonageAnswer(
    body: Record<string, unknown>,
    line: Line,
  ): Promise<Response> {
    const uuid = String(body.uuid ?? "");
    const callId = await callIdOfUuid(uuid);
    if (!callId) return nccoResponse([talk(sayOf(SORRY))]);
    const now = Date.now();
    this.sql.exec("DELETE FROM pending WHERE at < ?", now - PENDING_MS);
    const connected = Boolean(this.desk());
    if (this.customer()) {
      const refused = await this.admit(callId, !connected);
      // Vonage has no "reject": an empty NCCO ends the call at once, nothing connected. The call is
      // not remembered, so nothing Vonage later reports about it is ever charged (M1).
      if (refused) {
        this.sql.exec("DELETE FROM vonage_calls WHERE call = ?", callId);
        return nccoResponse([]);
      }
    }
    await this.rememberVonage(
      callId,
      uuid,
      body.conversation_uuid,
      body.region_url,
    );
    if (!connected) {
      this.log(
        `call ${callId} line=${line.name}: install not connected, handed over`,
      );
      return nccoResponse(await this.vonageForward(callId));
    }
    const key = randomKey();
    this.sql.exec(
      "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
      await sha256HexWeb(key),
      callId,
      now,
    );
    const host = new URL(this.env.PUBLIC_BASE_URL).host;
    return nccoResponse([
      websocketConnect(`wss://${host}/vonage/media/${line.name}`, {
        key,
        from: e164OfVonage(body.from),
      }),
      // A billed call is put through only by `transfer`, which first sets the leg's minute aside.
      ...(this.customer() ? [] : await this.vonageForward(callId)),
    ]);
  }

  /**
   * Vonage's event webhook for a call this line answered or placed; other legs are not its calls.
   * An outgoing call's end that comes before the relay has stored the call (Vonage can report a
   * failure before its API answer is read) is kept for a minute and applied once it is (L5).
   */
  private async vonageEvent(body: Record<string, unknown>): Promise<Response> {
    const uuid = String(body.uuid ?? "").toLowerCase();
    const callId = await callIdOfUuid(uuid);
    // Only how a call ended, as Twilio's status callback reports it; Vonage's other states are not.
    const status = twilioStatusOf(body.status);
    if (!callId || !ENDED.includes(status))
      return new Response(null, { status: 204 });
    if (!this.uuidOf(callId)) {
      if (body.direction === "outbound") {
        const now = Date.now();
        this.sql.exec(
          "DELETE FROM vonage_early WHERE at < ?",
          now - VONAGE_EARLY_MS,
        );
        this.sql.exec(
          "INSERT OR REPLACE INTO vonage_early (uuid, status, duration, at) VALUES (?, ?, ?, ?)",
          uuid,
          status,
          String(body.duration ?? "0").slice(0, 12),
          now,
        );
      }
      return new Response(null, { status: 204 });
    }
    return this.status({
      CallSid: callId,
      CallStatus: status,
      CallDuration: String(body.duration ?? "0"),
    });
  }

  /** An outgoing call's end that came before the call was stored: applied now (L5). */
  private async vonageEarlyEnd(callId: string) {
    const uuid = this.uuidOf(callId);
    const [early] = this.sql
      .exec<{ status: string; duration: string; at: number }>(
        "SELECT status, duration, at FROM vonage_early WHERE uuid = ?",
        uuid,
      )
      .toArray();
    this.sql.exec("DELETE FROM vonage_early WHERE uuid = ?", uuid);
    if (!early || Date.now() - early.at > VONAGE_EARLY_MS) return;
    await this.status({
      CallSid: callId,
      CallStatus: early.status,
      CallDuration: early.duration,
    });
  }

  /**
   * The forwarded leg's events, on the route its call's hand-over named (H1): its uuid is recorded
   * against the call (so the call's end hangs it up too, M2), and its end is charged to that call
   * once, as Twilio's `<Dial action>` report is. A leg that reports after its call has ended is
   * hung up.
   */
  private async vonageDialed(
    body: Record<string, unknown>,
    key: string,
    line: Line,
  ): Promise<Response> {
    const done = new Response(null, { status: 204 });
    if (!key) return done;
    const hash = await sha256HexWeb(key);
    const [row] = this.sql
      .exec<{ call: string; leg: string; charged: number; ended: number }>(
        "SELECT call, leg, charged, ended FROM vonage_legs WHERE key = ?",
        hash,
      )
      .toArray();
    const leg = String(body.uuid ?? "").toLowerCase();
    const call = row ? this.vonageCall(row.call) : null;
    if (
      !row ||
      !call ||
      !isVonageUuid(leg) ||
      leg === call.uuid ||
      (row.leg && row.leg !== leg) ||
      !line.fallback ||
      e164OfVonage(body.to) !== line.fallback
    )
      return done;
    if (!row.leg)
      this.sql.exec("UPDATE vonage_legs SET leg = ? WHERE key = ?", leg, hash);
    const status = twilioStatusOf(body.status);
    if (row.ended === 1 && !ENDED.includes(status))
      await this.vonageHangLeg({ key: hash, leg }, call.region, row.call);
    if (status !== "completed" || row.charged) return done;
    this.sql.exec("UPDATE vonage_legs SET charged = 1 WHERE key = ?", hash);
    await this.dialed(
      { CallSid: row.call, DialCallDuration: String(body.duration ?? "0") },
      line,
    );
    return done;
  }

  /** Places an outgoing call through Vonage's API; the relay's id for it, or "" if not placed. */
  private async placeVonage(
    line: Line,
    to: string,
    key: string,
    base: string,
    host: string,
  ): Promise<string> {
    const response = await this.vonageApi((jwt) =>
      createCallRequest(jwt, {
        from: line.number,
        to,
        ncco: [
          websocketConnect(
            `wss://${host}/vonage/media/${line.name}`,
            { key, direction: "outgoing" },
            OUT_MAX_SECONDS,
          ),
        ],
        eventUrl: `${base}/vonage/event`,
        ringSeconds: OUT_RING_SECONDS,
        maxSeconds: OUT_MAX_SECONDS,
      }),
    );
    const answer =
      response && vonageAccepted(response)
        ? ((await response.json().catch(() => null)) as {
            uuid?: unknown;
            conversation_uuid?: unknown;
          } | null)
        : null;
    if (!isVonageUuid(answer?.uuid)) return "";
    const callId = await callIdOfUuid(answer.uuid);
    await this.rememberVonage(callId, answer.uuid, answer.conversation_uuid);
    return callId;
  }

  /** The install's message for a Vonage call: audio as 20 ms PCM frames, a mark, a clear. */
  private toVonage(
    socket: CfWebSocket,
    attachment: VonageAttachment,
    message: ReturnType<typeof parseDeskMessage> & object,
  ) {
    const callId = message.callId;
    const size = frameBytes(attachment.rate ?? 8000);
    if (message.type === "media") {
      if (
        typeof message.payload !== "string" ||
        message.payload.length > MAX_AUDIO_B64
      )
        return;
      const { frames, carry } = splitFrames(
        deskPayloadToL16(message.payload, attachment.rate ?? 8000),
        this.carries.get(callId) ?? new Uint8Array(),
        size,
      );
      this.carries.set(callId, carry);
      for (const frame of frames) socket.send(frame);
    } else if (message.type === "mark") {
      // What is held back plays first, padded with silence to a whole frame.
      const carry = this.carries.get(callId);
      this.carries.delete(callId);
      if (carry?.length) {
        const padded = new Uint8Array(size);
        padded.set(carry);
        socket.send(padded);
      }
      if (typeof message.name === "string" && message.name.length <= 64)
        socket.send(
          JSON.stringify({ action: "notify", payload: { name: message.name } }),
        );
    } else if (message.type === "clear") {
      this.carries.delete(callId);
      socket.send(JSON.stringify({ action: "clear" }));
    }
  }

  /** Vonage's media socket: the first text message carries the one-time key; then PCM frames. */
  private async onVonageMessage(
    socket: CfWebSocket,
    attachment: VonageAttachment,
    raw: string | ArrayBuffer,
  ) {
    if (typeof raw !== "string") {
      if (!attachment.callId || !attachment.rate || attachment.ended) return;
      if (raw.byteLength === 0 || raw.byteLength > MAX_FRAME) return;
      this.toDesk({
        type: "media",
        callId: attachment.callId,
        payload: l16ToDeskPayload(new Uint8Array(raw), attachment.rate),
      });
      return;
    }
    if (raw.length > MAX_FRAME) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!event || typeof event !== "object") return;
    if (event.event === "websocket:connected") {
      if (attachment.callId) return;
      const key = typeof event.key === "string" ? event.key : "";
      const hash = key ? await sha256HexWeb(key) : "";
      const [entry] = this.sql
        .exec<{ call: string; at: number }>(
          "SELECT call, at FROM pending WHERE key = ?",
          hash,
        )
        .toArray();
      this.sql.exec("DELETE FROM pending WHERE key = ?", hash);
      const line = this.line();
      const rate = rateOf(event["content-type"]);
      if (
        !entry ||
        !line ||
        !rate ||
        Date.now() - entry.at > PENDING_MS ||
        !this.uuidOf(entry.call)
      ) {
        socket.close(1008, "unknown call");
        return;
      }
      socket.serializeAttachment({
        kind: "vonage",
        callId: entry.call,
        rate,
        startedAt: Date.now(),
      } satisfies VonageAttachment);
      this.calls.set(entry.call, socket);
      const from = typeof event.from === "string" ? event.from : "";
      const out = this.outgoing(entry.call);
      if (
        !this.toDesk(
          out
            ? {
                type: "call.start",
                callId: entry.call,
                direction: "outgoing",
                requestId: out.request,
                from: line.number,
              }
            : {
                type: "call.start",
                callId: entry.call,
                from: E164.test(from) ? from : "",
                to: line.number,
              },
        )
      ) {
        await this.transfer(entry.call, "install gone before the stream");
        socket.close(1000, "no install");
        await this.reschedule();
        return;
      }
      this.log(`call ${entry.call} line=${line.name} started (Vonage)`);
      return;
    }
    if (!attachment.callId) return;
    if (event.event === "websocket:dtmf") {
      const digit = String(event.digit ?? "");
      if (/^[0-9*#]$/.test(digit))
        this.toDesk({ type: "dtmf", callId: attachment.callId, digit });
    } else if (event.event === "websocket:notify") {
      const name = (event.payload as { name?: unknown } | undefined)?.name;
      if (typeof name === "string" && name.length <= 64)
        this.toDesk({ type: "mark", callId: attachment.callId, name });
    }
  }

  // ---- the Hibernation API's handlers ----------------------------------------------------------

  async webSocketMessage(socket: CfWebSocket, raw: string | ArrayBuffer) {
    const attachment = socket.deserializeAttachment() as
      | DeskAttachment
      | TwilioAttachment
      | VonageAttachment;
    if (attachment?.kind === "vonage")
      return this.onVonageMessage(socket, attachment, raw);
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    if (attachment?.kind === "desk") await this.onDeskMessage(text);
    else await this.onTwilioMessage(socket, text);
  }

  private async onDeskMessage(raw: string) {
    const dial = parseDial(raw);
    if (dial) {
      await this.dial(dial);
      await this.reschedule();
      return;
    }
    const message = parseDeskMessage(raw);
    if (!message) return;
    // Only this line's calls are in this object: an install can act on no other.
    const twilio = this.twilioSocket(message.callId);
    if (!twilio) return;
    if (message.type === "transfer") {
      await this.transfer(message.callId, "the install asked");
      await this.reschedule();
      return;
    }
    if (message.type === "hangup") {
      await this.redirect(message.callId, "<Hangup/>");
      return;
    }
    const attachment = twilio.deserializeAttachment() as
      | TwilioAttachment
      | VonageAttachment;
    if (attachment.kind === "vonage") {
      this.toVonage(twilio, attachment, message);
      return;
    }
    const frame = attachment.plivo
      ? deskToPlivo(message, attachment.streamSid, MAX_AUDIO_B64)
      : deskToTwilio(message, attachment.streamSid);
    const sent = frame && attachment.telnyx ? toTelnyxMedia(frame) : frame;
    if (sent) twilio.send(sent);
  }

  private async onTwilioMessage(socket: CfWebSocket, raw: string) {
    const attachment = socket.deserializeAttachment() as TwilioAttachment;
    const event = attachment?.telnyx
      ? await fromTelnyxMedia(raw)
      : attachment?.plivo
        ? plivoEvent(raw)
        : parseTwilioEvent(raw);
    if (!event) return;
    if (attachment?.plivo && event.start)
      // Plivo names the call by its UUID; the line knows it by the id the install sees.
      event.start.callSid = this.plivoCallOf(event.start.callSid ?? "") ?? "";
    // SignalWire may write a call id in upper case: the line knows it in lower case (S2).
    if (event.start?.callSid && this.line()?.provider === "signalwire")
      event.start.callSid = swCallIdOf(event.start.callSid);
    if (event.event === "start") {
      const key = event.start?.customParameters?.key ?? "";
      const hash = key ? await sha256HexWeb(key) : "";
      const [entry] = this.sql
        .exec<{ call: string; at: number }>(
          "SELECT call, at FROM pending WHERE key = ?",
          hash,
        )
        .toArray();
      this.sql.exec("DELETE FROM pending WHERE key = ?", hash);
      const line = this.line();
      if (
        !entry ||
        !line ||
        Date.now() - entry.at > PENDING_MS ||
        entry.call !== event.start?.callSid ||
        !event.start?.streamSid
      ) {
        socket.close(1008, "unknown call");
        return;
      }
      // A Telnyx call's verified stream start is its answer, if Telnyx's call.answered is lost (T1).
      if (attachment?.telnyx) this.telnyx.answering(entry.call);
      socket.serializeAttachment({
        kind: "twilio",
        telnyx: attachment?.telnyx,
        ...(attachment?.plivo ? { plivo: true } : {}),
        callId: entry.call,
        streamSid: event.start.streamSid,
        startedAt: Date.now(),
      } satisfies TwilioAttachment);
      this.calls.set(entry.call, socket);
      const from = event.start.customParameters?.from ?? "";
      const out = this.outgoing(entry.call);
      if (
        !this.toDesk(
          out
            ? {
                type: "call.start",
                callId: entry.call,
                direction: "outgoing",
                requestId: out.request,
                from: line.number,
              }
            : {
                type: "call.start",
                callId: entry.call,
                from: E164.test(from) ? from : "",
                to: line.number,
              },
        )
      ) {
        // The install went away between the webhook and the stream: hand the caller over.
        await this.transfer(entry.call, "install gone before the stream");
        socket.close(1000, "no install");
        await this.reschedule();
        return;
      }
      this.log(`call ${entry.call} line=${line.name} started`);
      return;
    }
    if (!attachment?.callId) return;
    if (event.event === "stop") {
      this.endCall(socket, "caller or Twilio ended it");
      return;
    }
    const message = twilioToDesk(event, attachment.callId);
    if (message) this.toDesk(message);
  }

  /**
   * The install asks for an outgoing call (v0.1.72). The relay alone decides: a Greek number that is
   * not premium rate, a line a customer pays for, blackark.uk answering, the first minute paid for,
   * and the limits (OUT_MAX_LIVE at once, OUT_MAX_DAY in 24 hours). The minute is set aside before
   * Twilio is asked to dial, and the call is then held to the balance minute by minute like any other.
   */
  private async dial(message: DialMessage) {
    const reply = (
      result: { ok: true; callId: string } | { ok: false; reason: DialRefusal },
    ) =>
      this.toDesk({
        type: "dial.result",
        requestId: message.requestId,
        ...result,
      });
    const line = this.line();
    const name = line?.name;
    const kind = outgoingKind(message.to);
    if (!kind) return reply({ ok: false, reason: "number" });
    if (!line || !this.customer())
      return reply({ ok: false, reason: "not-billed" });
    const provider = line.provider ?? "twilio";
    if (!this.providerReady(provider))
      return reply({ ok: false, reason: "unavailable" });
    const now = Date.now();
    this.sql.exec("DELETE FROM outgoing WHERE at < ?", now - DAY_MS);
    const [counts] = this.sql
      .exec<{ live: number; day: number }>(
        "SELECT COALESCE(SUM(live), 0) AS live, COUNT(*) AS day FROM outgoing",
      )
      .toArray();
    // One call per request: a request id seen today (being dialled, on a call or done) is not
    // dialled again, so its place-holder and meter can never be overwritten.
    const [seen] = this.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM outgoing WHERE request = ?",
        message.requestId,
      )
      .toArray();
    if ((seen?.n ?? 0) > 0) return reply({ ok: false, reason: "failed" });
    if ((counts?.live ?? 0) >= OUT_MAX_LIVE)
      return reply({ ok: false, reason: "limit-live" });
    if ((counts?.day ?? 0) >= OUT_MAX_DAY)
      return reply({ ok: false, reason: "limit-day" });
    // Counted at once, before anything is awaited, so that requests sent together cannot all pass
    // the limits; given back if the call is not placed. Held under the request until Twilio names it.
    const hold = `out-${message.requestId}`;
    this.sql.exec(
      "INSERT OR REPLACE INTO outgoing (call, request, kind, at, live) VALUES (?, ?, ?, ?, 1)",
      hold,
      message.requestId,
      kind,
      now,
    );
    const view = await this.balance();
    if (!view) {
      this.sql.exec("DELETE FROM outgoing WHERE call = ?", hold);
      return reply({ ok: false, reason: "unreachable" });
    }
    this.tellDesk(view);
    const rate = this.rates()[kind];
    if (this.available() < rate) {
      this.sql.exec("DELETE FROM outgoing WHERE call = ?", hold);
      this.log(`line=${name}: outgoing call refused, balance used up`);
      return reply({ ok: false, reason: "balance" });
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO meters (call, started, minutes, reserved, reserved_forward, forward, ending) VALUES (?, ?, 1, ?, 0, NULL, 0)",
      hold,
      now,
      rate,
    );
    if (this.isPlivo()) {
      const sid = await this.plivoPlace(line, message.to);
      if (!sid) {
        this.sql.exec("DELETE FROM meters WHERE call = ?", hold);
        this.sql.exec("DELETE FROM outgoing WHERE call = ?", hold);
        this.log(`line=${name}: outgoing call NOT PLACED (Plivo refused)`);
        return reply({ ok: false, reason: "failed" });
      }
      this.sql.exec("UPDATE meters SET call = ? WHERE call = ?", sid, hold);
      this.sql.exec("UPDATE outgoing SET call = ? WHERE call = ?", sid, hold);
      this.log(`call ${sid} line=${name}: outgoing call placed (${kind})`);
      return reply({ ok: true, callId: sid });
    }
    const key = randomKey();
    const base = this.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
    const host = new URL(base).host;
    const sid =
      provider === "telnyx"
        ? await this.telnyx.dial({
            line: line.name,
            from: line.number,
            to: message.to,
            streamUrl: `wss://${host}/telnyx/media/${line.name}`,
            key,
            requestId: message.requestId,
            ringSeconds: OUT_RING_SECONDS,
            maxSeconds: OUT_MAX_SECONDS,
          })
        : provider === "vonage"
          ? await this.placeVonage(line, message.to, key, base, host)
          : await this.twilioDial(line, message.to, key, hold);
    if (!validCallId(line, sid)) {
      this.sql.exec("DELETE FROM meters WHERE call = ?", hold);
      this.sql.exec("DELETE FROM outgoing WHERE call = ?", hold);
      this.sql.exec("DELETE FROM sw_next WHERE call = ?", hold);
      this.log(
        `line=${name}: outgoing call NOT PLACED (${PROVIDER_NAMES[provider]} refused)`,
      );
      return reply({ ok: false, reason: "failed" });
    }
    this.sql.exec("UPDATE meters SET call = ? WHERE call = ?", sid, hold);
    this.sql.exec("UPDATE outgoing SET call = ? WHERE call = ?", sid, hold);
    this.sql.exec("UPDATE sw_next SET call = ? WHERE call = ?", sid, hold);
    // The key lives as long as the call may ring (`at` is set ahead to allow for it).
    this.sql.exec(
      "INSERT INTO pending (key, call, at) VALUES (?, ?, ?)",
      await sha256HexWeb(key),
      sid,
      now + OUT_PENDING_MS - PENDING_MS,
    );
    this.log(`call ${sid} line=${name}: outgoing call placed (${kind})`);
    reply({ ok: true, callId: sid });
    // Vonage may have reported the call's end before it was stored (L5).
    if (provider === "vonage") await this.vonageEarlyEnd(sid);
    // A Telnyx call that ended while dial() waited for Telnyx: its end applied now (T1 c).
    if (provider === "telnyx")
      await this.telnyxEnded(sid, this.telnyx.endedEarly(sid));
  }

  /** Whether the provider's settings are there for the relay to place a call through it. */
  private providerReady(provider: NonNullable<Line["provider"]>): boolean {
    switch (provider) {
      case "signalwire":
        return signalwireReady(this.env);
      case "telnyx":
        return telnyxReady(this.env);
      case "plivo":
        return this.plivoReady();
      case "vonage":
        return Boolean(vonageConfig(this.env));
      default:
        return ACCOUNT_SID.test(this.env.TWILIO_ACCOUNT_SID ?? "");
    }
  }

  /**
   * Twilio's REST call that places an outgoing call, or SignalWire's (the same API; its cXML is
   * fetched from this relay under a one-time key, kept on the `hold` id until the call has its own):
   * the call's id, or "".
   */
  private async twilioDial(line: Line, to: string, key: string, hold: string) {
    const base = this.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
    const host = new URL(base).host;
    const answered = outgoingTwiml(
      `wss://${host}${routePrefix(line)}/media/${line.name}`,
      key,
    );
    const request =
      line.provider === "signalwire"
        ? swDialRequest(this.env, {
            from: line.number,
            to,
            url: await this.nextUrl(line, hold, answered),
            statusCallback: `${base}/signalwire/status`,
          })
        : dialRequest(this.env.TWILIO_ACCOUNT_SID, this.env.TWILIO_AUTH_TOKEN, {
            from: line.number,
            to,
            twiml: answered,
            statusCallback: `${base}/twilio/status`,
          });
    const response = await this.platform
      .fetch(request.url, request.init)
      .catch(() => null);
    const sid = response?.ok
      ? String(
          (
            (await response.json().catch(() => null)) as {
              sid?: unknown;
            } | null
          )?.sid ?? "",
        )
      : "";
    // SignalWire may write the id in upper case: the line knows it in lower case (S2).
    return line.provider === "signalwire" ? swCallIdOf(sid) : sid;
  }

  /** Tells the install once that a call's stream ended (the mark survives hibernation). */
  private endCall(socket: CfWebSocket, reason: string) {
    const attachment = socket.deserializeAttachment() as TwilioAttachment;
    if (!attachment?.callId || attachment.ended) return;
    socket.serializeAttachment({ ...attachment, ended: true });
    this.calls.delete(attachment.callId);
    this.carries.delete(attachment.callId);
    this.toDesk({ type: "call.end", callId: attachment.callId });
    this.log(
      `call ${attachment.callId} line=${this.line()?.name} ended (${reason}) after ${Math.round((Date.now() - (attachment.startedAt ?? Date.now())) / 1000)}s`,
    );
  }

  async webSocketClose(socket: CfWebSocket, code = 1000) {
    // Completes the close the other end began, as Cloudflare's Hibernation examples do.
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, "closed");
    } catch {}
    const attachment = socket.deserializeAttachment() as
      | DeskAttachment
      | TwilioAttachment;
    if (attachment?.kind === "desk") {
      // Only the current install's going matters; a replaced one is already gone.
      if (this.state.getWebSockets("desk").some((desk) => desk !== socket))
        return;
      this.log(`line=${this.line()?.name}: install disconnected`);
      // Calls the install was answering go to the fallback rather than to silence.
      for (const twilio of this.state.getWebSockets("twilio")) {
        const call = twilio.deserializeAttachment() as TwilioAttachment;
        if (call?.callId && twilio !== socket)
          await this.transfer(call.callId, "install disconnected");
      }
      await this.reschedule();
      return;
    }
    this.endCall(socket, "stream closed");
  }

  async webSocketError(socket: CfWebSocket) {
    await this.webSocketClose(socket);
  }
}
