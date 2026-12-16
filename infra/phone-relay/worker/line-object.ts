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
 */
import {
  ACCOUNT_SID,
  type BalanceView,
  BUSY,
  balanceMessage,
  billingHeaders,
  type CallPart,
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
  isSipAddress,
  type Line,
  lineNumberFromAddress,
  MARGIN_MS,
  MAX_CALL_MS,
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
  xml,
} from "../core";
import { call } from "./directory-object";
import {
  billingCallId,
  routePrefix,
  SW_OUT_MAX_MINUTES,
  signalwireReady,
  swDialRequest,
  swRedirectRequest,
  validCallId,
} from "./signalwire";
import {
  decodeState,
  fromTelnyxMedia,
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

/** The header the Worker names the line in; set only by this Worker's own code. */
export const LINE_HEADER = "x-phone-line";
/** An install may send this to keep its socket warm; the runtime answers without waking the object. */
export const PING = '{"type":"ping"}';
export const PONG = '{"type":"pong"}';

type DeskAttachment = { kind: "desk" };
type TwilioAttachment = {
  kind: "twilio";
  /** The media socket is Telnyx's (#109): its frames are turned into Twilio's and back. */
  telnyx?: boolean;
  callId?: string;
  streamSid?: string;
  startedAt?: number;
  ended?: boolean;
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
    this.telnyx = new TelnyxCalls(this.sql, env, platform);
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
    const request =
      line?.provider === "signalwire"
        ? swRedirectRequest(
            this.env,
            callId,
            await this.nextUrl(line, callId, body),
          )
        : redirectRequest(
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
      this.log(
        `call ${callId} line=${name} charged ${parts.map((part) => `${part.kind} ${part.seconds}s`).join(", ")}`,
      );
      return;
    }
    this.sql.exec(
      "INSERT INTO unsent (call, parts, first_at, cost) VALUES (?, ?, ?, ?)",
      billedId,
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
        callId: row.call,
        parts: JSON.parse(row.parts),
      });
      if (!view) return;
      this.sql.exec("DELETE FROM unsent WHERE id = ?", row.id);
      this.tellDesk(view);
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
    await this.telnyx.hangUpDue(now);
    await this.reschedule();
  }

  // ---- requests from the Worker ----------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const header = request.headers.get(LINE_HEADER);
    if (header) this.setMeta("line", header);
    const line = this.line();
    switch (path) {
      case "/desk":
        return this.acceptDesk();
      case "/media": {
        const { client, server } = this.platform.socketPair();
        this.state.acceptWebSocket(server, ["twilio"]);
        server.serializeAttachment({
          kind: "twilio",
          telnyx:
            new URL(request.url).searchParams.get("provider") === "telnyx",
        } satisfies TwilioAttachment);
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
    else answer = new Response("Not found.", { status: 404 });
    await this.reschedule();
    return answer;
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
    const payload = event.payload ?? {};
    const ccid = String(payload.call_control_id ?? "");
    if (!ccid || !this.telnyx.firstTime(String(event.id))) return done;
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
      return done;
    }
    // A leg the relay put a call through to: only for a call of this line.
    if (state.fwd) {
      if (!this.telnyx.has(state.fwd)) return done;
      if (event.type === "call.answered")
        this.telnyx.legAnswered(ccid, state.fwd, event.at);
      if (event.type === "call.hangup") {
        const seconds = this.telnyx.legEnded(ccid, event.at);
        if (seconds > 0)
          await this.dialed(
            { CallSid: state.fwd, DialCallDuration: String(seconds) },
            line,
          );
        // As Twilio's <Dial>: when the forwarded leg ends, so does the call.
        await this.redirect(state.fwd, "<Hangup/>");
      }
      return done;
    }
    const callId = await telnyxCallId(ccid);
    if (!this.telnyx.has(callId)) return done;
    if (event.type === "call.answered") {
      const next = this.telnyx.answered(callId, event.at);
      if (next)
        await this.telnyx.apply(callId, next, line, "answered", this.byeMs());
    } else if (event.type === "call.hangup") {
      const ended = this.telnyx.ended(callId, event.at, payload.hangup_cause);
      if (ended)
        await this.status({
          CallSid: callId,
          CallStatus: ended.status,
          CallDuration: String(ended.duration),
        });
    } else if (
      event.type === "streaming.stopped" ||
      event.type === "streaming.failed"
    ) {
      // What TwiML would do after <Connect>: hang up, or the fallback for a line nobody pays for.
      const after = this.telnyx.takeAfter(callId);
      if (after)
        await this.telnyx.apply(callId, after, line, "redirect", this.byeMs());
    }
    return done;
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

  // ---- the Hibernation API's handlers ----------------------------------------------------------

  async webSocketMessage(socket: CfWebSocket, raw: string | ArrayBuffer) {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    const attachment = socket.deserializeAttachment() as
      | DeskAttachment
      | TwilioAttachment;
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
    const attachment = twilio.deserializeAttachment() as TwilioAttachment;
    const frame = deskToTwilio(message, attachment.streamSid);
    const sent = frame && attachment.telnyx ? toTelnyxMedia(frame) : frame;
    if (sent) twilio.send(sent);
  }

  private async onTwilioMessage(socket: CfWebSocket, raw: string) {
    const attachment = socket.deserializeAttachment() as TwilioAttachment;
    const event = attachment?.telnyx
      ? await fromTelnyxMedia(raw)
      : parseTwilioEvent(raw);
    if (!event) return;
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
      socket.serializeAttachment({
        kind: "twilio",
        telnyx: attachment?.telnyx,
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
    const key = randomKey();
    const host = new URL(this.env.PUBLIC_BASE_URL).host;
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
    return reply({ ok: true, callId: sid });
  }

  /** Whether the provider's settings are there for the relay to place a call through it. */
  private providerReady(provider: NonNullable<Line["provider"]>): boolean {
    switch (provider) {
      case "signalwire":
        return signalwireReady(this.env);
      case "telnyx":
        return telnyxReady(this.env);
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
    return response?.ok
      ? String(
          (
            (await response.json().catch(() => null)) as {
              sid?: unknown;
            } | null
          )?.sid ?? "",
        )
      : "";
  }

  /** Tells the install once that a call's stream ended (the mark survives hibernation). */
  private endCall(socket: CfWebSocket, reason: string) {
    const attachment = socket.deserializeAttachment() as TwilioAttachment;
    if (!attachment?.callId || attachment.ended) return;
    socket.serializeAttachment({ ...attachment, ended: true });
    this.calls.delete(attachment.callId);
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
