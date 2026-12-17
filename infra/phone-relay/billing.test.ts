/**
 * The prepaid phone balance in the relay (#109, v0.1.47; Amgad 17 Nov): never below zero. Each test
 * runs a fresh relay with a stand-in blackark.uk (it checks the relay's signature and keeps the
 * balance) and a stand-in Twilio API, with a "minute" of 300 ms. Nothing leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  type CallPart,
  costOf,
  createRelay,
  forwardKind,
  type Line,
  sha256Hex,
  twilioSignature,
} from "./relay";

const accountSid = `AC${"1".repeat(32)}`;
const authToken = "test-auth-token";
const billingUrl = "https://blackark.example/checkin/phone/";
const secret = "relay-secret-for-tests-0123456789abcdef";
// Partner Pack v1.3 (Amgad, 30 Nov 2026): the only rates.
const rates = { incoming: 129, landline: 140, mobile: 193 };
const callId = (n: number) => `CA${String(n).padStart(32, "0")}`;
const lineToken = "billed-line-token";
/** Billed, its install connected in tests that need it. */
const billedLine: Line = {
  name: "billed-shop",
  number: "+302101111111",
  tokenSha256: sha256Hex(lineToken),
  fallback: "+306911111111",
  customerId: "demo-phone",
};
/** Billed, the same customer, never connected: calls go to its (mobile) fallback. */
const offlineLine: Line = {
  name: "billed-offline",
  number: "+302104444444",
  tokenSha256: sha256Hex("offline-line-token"),
  fallback: "+306944444444",
  customerId: "demo-phone",
};
const trialLine: Line = {
  name: "trial-shop",
  number: "+302102222222",
  tokenSha256: sha256Hex("trial-line-token"),
  fallback: "+302103333333",
};

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function setup(options: {
  balance: number;
  reachable?: boolean;
  refreshMs?: number;
}) {
  const asked: Record<string, unknown>[] = [];
  const alerts: { subject: string; body: string }[] = [];
  const twilio: string[] = [];
  const created: { url: string; body: string }[] = [];
  let nextSid = 900;
  const bank = {
    balance: options.balance,
    reachable: options.reachable ?? true,
  };
  const view = () => ({
    customerId: "demo-phone",
    balanceMils: bank.balance,
    state:
      bank.balance < rates.incoming
        ? "empty"
        : bank.balance <= 11580
          ? "low"
          : "ok",
    minutesLeftAtLeast: Math.floor(Math.max(0, bank.balance) / rates.mobile),
    topUpUrl:
      "https://blackark.example/checkin/buy/?topup=1&customer=demo-phone",
    rates,
  });
  let base = "";
  const relay = createRelay({
    accountSid,
    authToken,
    get publicBaseUrl() {
      return base;
    },
    lines: () => [billedLine, offlineLine, trialLine],
    billing: {
      url: billingUrl,
      secret,
      minuteMs: 300,
      marginMs: 100,
      refreshMs: options.refreshMs,
    },
    fetch: (async (url: string, init: RequestInit) => {
      if (url !== billingUrl) {
        twilio.push(String(init.body));
        created.push({ url, body: String(init.body) });
        if (url.endsWith("/Calls.json"))
          return Response.json({ sid: callId(nextSid++) }, { status: 201 });
        return new Response("{}", { status: 200 });
      }
      const headers = init.headers as Record<string, string>;
      const body = String(init.body);
      const expected = createHmac("sha256", secret)
        .update(`${headers["x-ark-time"]}.${body}`)
        .digest("hex");
      if (headers["x-ark-signature"] !== expected)
        return new Response("{}", { status: 403 });
      const request = JSON.parse(body);
      asked.push(request);
      if (!bank.reachable) return new Response("down", { status: 502 });
      if (request.action === "charge") {
        bank.balance = Math.max(
          0,
          bank.balance - costOf(request.parts as CallPart[], rates),
        );
      }
      return Response.json(view());
    }) as typeof fetch,
    log: () => {},
    alert: async (subject, body) => {
      alerts.push({ subject, body });
    },
  });
  const server = Bun.serve({
    port: 0,
    fetch: relay.fetch,
    websocket: relay.websocket,
  });
  base = `http://localhost:${server.port}`;
  stops.push(() => void server.stop(true));

  const post = (path: string, params: Record<string, string>) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSignature(
          authToken,
          `${base}${path}`,
          params,
        ),
      },
      body: new URLSearchParams(params).toString(),
    });
  const voice = (line: Line, n: number) =>
    post("/twilio/voice", {
      AccountSid: accountSid,
      CallSid: callId(n),
      From: "+306912345678",
      To: line.number,
    }).then((response) => response.text());
  const status = (line: Line, n: number, callStatus: string, seconds: number) =>
    post("/twilio/status", {
      AccountSid: accountSid,
      CallSid: callId(n),
      CallStatus: callStatus,
      CallDuration: String(seconds),
      To: line.number,
    });
  async function desk() {
    const socket = new WebSocket(`${base.replace("http", "ws")}/line`, {
      headers: { authorization: `Bearer ${lineToken}` },
    } as never);
    const received: Record<string, unknown>[] = [];
    socket.onmessage = (event) => received.push(JSON.parse(String(event.data)));
    stops.push(() => socket.close());
    await until(() => received.some((m) => m.type === "phone.balance"));
    return Object.assign(received, {
      send: (message: Record<string, unknown>) =>
        socket.send(JSON.stringify(message)),
    });
  }
  const outgoingStatus = (
    line: Line,
    n: number,
    callStatus: string,
    seconds: number,
  ) =>
    post("/twilio/status", {
      AccountSid: accountSid,
      CallSid: callId(n),
      CallStatus: callStatus,
      CallDuration: String(seconds),
      Direction: "outbound-api",
      From: line.number,
      To: "+302107654321",
    });
  return {
    relay,
    asked,
    alerts,
    twilio,
    bank,
    post,
    voice,
    status,
    desk,
    base,
    created: () => created.filter((c) => c.url.endsWith("/Calls.json")),
    outgoingStatus,
  };
}

const until = async (check: () => boolean, ms = 2000) => {
  for (let i = 0; i < ms / 10 && !check(); i++) await Bun.sleep(10);
  expect(check()).toBe(true);
};

describe("the prepaid phone balance in the relay (#109)", () => {
  test("asks for the balance before answering, never sending the caller's number", async () => {
    const t = setup({ balance: 10000 });
    await t.desk();
    t.asked.length = 0;
    const twiml = await t.voice(billedLine, 1);
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    expect(JSON.stringify(t.asked)).not.toContain("+306912345678");
    expect(twiml).toContain("<Connect><Stream");
    // A billed call is put through only by a transfer that sets its minute aside first.
    expect(twiml).toContain("</Connect><Hangup/>");
    expect(t.relay.state.meters.get(callId(1))?.reserved).toBe(129);
  });

  test("a balance that cannot pay a first minute: not answered (busy, which Twilio does not bill)", async () => {
    const t = setup({ balance: 77 });
    expect(await t.voice(billedLine, 2)).toContain('<Reject reason="busy"/>');
    expect(t.relay.state.meters.size).toBe(0);
  });

  test("blackark.uk unreachable and no balance known: busy, and BlackArk is alerted", async () => {
    const t = setup({ balance: 10000, reachable: false });
    expect(await t.voice(billedLine, 3)).toContain('<Reject reason="busy"/>');
    await until(() => t.alerts.length === 1);
    expect(t.alerts[0]?.subject).toContain("blackark.uk is not answering");
  });

  test("blackark.uk unreachable: ONE call on the last balance known, then busy until it answers again; one alert", async () => {
    const t = setup({ balance: 10000 });
    await t.desk(); // the relay now knows the balance
    t.bank.reachable = false;
    expect(await t.voice(billedLine, 20)).toContain("<Connect>");
    // The one call is still held to that balance, minute by minute.
    expect(t.relay.state.meters.get(callId(20))?.reserved).toBe(129);
    expect(await t.voice(billedLine, 21)).toContain('<Reject reason="busy"/>');
    expect(await t.voice(billedLine, 22)).toContain('<Reject reason="busy"/>');
    await until(() => t.alerts.length === 1);
    expect(t.alerts[0]?.body).toContain("ONE call per customer");
    expect(t.alerts[0]?.body).not.toContain("+3069");
    // blackark.uk answers again: calls are answered as usual, and no second alert.
    t.bank.reachable = true;
    expect(await t.voice(billedLine, 23)).toContain("<Connect>");
    // A new outage within the hour is not alerted again.
    t.bank.reachable = false;
    expect(await t.voice(billedLine, 24)).toContain("<Connect>");
    expect(await t.voice(billedLine, 25)).toContain('<Reject reason="busy"/>');
    await Bun.sleep(30);
    expect(t.alerts.length).toBe(1);
  });

  test("a line with no customer is not billed", async () => {
    const t = setup({ balance: 0 });
    const twiml = await t.voice(trialLine, 4);
    expect(t.asked).toEqual([]);
    expect(twiml).toContain("<Dial>+302103333333</Dial>");
  });

  test("each next minute is set aside before it starts; when it cannot be, the call hears one sentence and ends", async () => {
    const t = setup({ balance: 300 });
    const received = await t.desk();
    await t.voice(billedLine, 5);
    // 300 pays two minutes at 0.129 (258) but not a third.
    await until(() => t.relay.state.meters.get(callId(5))?.reserved === 258);
    await until(() =>
      t.twilio.some((body) => body.includes("%CF%84%CE%B5%CE%BB%CE%B5%CE%AF")),
    );
    const ended = decodeURIComponent(
      (t.twilio.find((body) => body.includes("Twiml")) ?? "").replace(
        /\+/g,
        " ",
      ),
    );
    expect(ended).toContain("Ο διαθέσιμος χρόνος της γραμμής τελείωσε");
    expect(ended).toContain("<Hangup/>");
    // The install hears it too. Its socket is another connection than Twilio's request, so the
    // message can arrive a moment after Twilio is asked: wait for it rather than look at once
    // (this failed on a busy CI runner, PR 253).
    await until(() =>
      received.some((m) => m.type === "call.ending" && m.callId === callId(5)),
    );
    // Nothing more is set aside after the cut.
    await Bun.sleep(400);
    expect(t.relay.state.meters.get(callId(5))?.reserved).toBe(258);
  });

  test("calls at the same time share one balance: together they never go past it", async () => {
    const t = setup({ balance: 260 });
    await t.desk();
    expect(await t.voice(billedLine, 6)).toContain("<Connect>");
    expect(await t.voice(billedLine, 7)).toContain("<Connect>");
    expect(await t.voice(billedLine, 8)).toContain('<Reject reason="busy"/>');
  });

  test("with no install, the forwarded leg's minute is set aside too, and its action reports the minutes", async () => {
    const t = setup({ balance: 321 });
    // 0.129 + 0.193 = 322: one mil short.
    expect(await t.voice(offlineLine, 9)).toContain('<Reject reason="busy"/>');
    t.bank.balance = 322;
    const twiml = await t.voice(offlineLine, 10);
    expect(twiml).toContain(
      `<Dial action="${t.base}/twilio/dialed">+306944444444</Dial>`,
    );
    expect(t.relay.state.meters.get(callId(10))?.reserved).toBe(322);
  });

  test("a top-up reaches the install with the next call, not only after a charge (v0.1.49 end-to-end finding)", async () => {
    const t = setup({ balance: 0 });
    const received = await t.desk();
    expect(received.at(-1)).toMatchObject({ state: "empty" });
    // The customer tops up on blackark.uk; the next call is answered, and the install hears it.
    t.bank.balance = 23_400;
    received.length = 0;
    expect(await t.voice(billedLine, 30)).toContain("<Connect>");
    await until(() =>
      received.some(
        (m) => m.type === "phone.balance" && m.balanceMils === 23_400,
      ),
    );
    expect(received.find((m) => m.type === "phone.balance")).toMatchObject({
      state: "ok",
    });
  });

  test("with no call at all, a top-up still reaches an install in its last hour or used up; one that is fine is not asked about", async () => {
    const t = setup({ balance: 0, refreshMs: 150 });
    const received = await t.desk();
    t.bank.balance = 23_400;
    received.length = 0;
    await until(() =>
      received.some(
        (m) => m.type === "phone.balance" && m.balanceMils === 23_400,
      ),
    );
    // Now "ok": the relay stops asking until a call or a charge says otherwise.
    await Bun.sleep(200);
    t.asked.length = 0;
    await Bun.sleep(400);
    expect(t.asked).toEqual([]);
  });

  test("a finished call is charged its seconds, what it set aside is let go, and the install hears the new balance", async () => {
    const t = setup({ balance: 10000 });
    const received = await t.desk();
    await t.voice(billedLine, 11);
    received.length = 0;
    t.asked.length = 0;
    expect((await t.status(billedLine, 11, "completed", 75)).status).toBe(204);
    await until(() => t.asked.length === 1);
    expect(t.asked[0]).toEqual({
      action: "charge",
      customerId: "demo-phone",
      callId: callId(11),
      parts: [{ kind: "incoming", seconds: 75 }],
    });
    await until(() => !t.relay.state.meters.has(callId(11)));
    // The charged balance (the call was also told the balance as it was answered).
    const charged = (m: Record<string, unknown>) =>
      m.type === "phone.balance" && m.balanceMils === 10000 - 2 * 129;
    await until(() => received.some(charged));
    expect(received.find(charged)).toMatchObject({
      balanceMils: 10000 - 2 * 129,
      topUpUrl:
        "https://blackark.example/checkin/buy/?topup=1&customer=demo-phone",
    });
  });

  test("an unanswered call is not charged, and lets go of what it set aside", async () => {
    const t = setup({ balance: 10000 });
    await t.voice(offlineLine, 12);
    t.asked.length = 0;
    await t.status(offlineLine, 12, "no-answer", 0);
    await Bun.sleep(30);
    expect(t.asked).toEqual([]);
    expect(t.relay.state.meters.has(callId(12))).toBe(false);
  });

  test("a forwarded leg is charged at the rate of the number it rang", async () => {
    const t = setup({ balance: 10000 });
    await t.voice(offlineLine, 13);
    t.asked.length = 0;
    const answer = await t.post("/twilio/dialed", {
      AccountSid: accountSid,
      CallSid: callId(13),
      DialCallStatus: "completed",
      DialCallDuration: "61",
      To: offlineLine.number,
    });
    expect(await answer.text()).toContain("<Hangup/>");
    await until(() => t.asked.length === 1);
    expect(t.asked[0]).toMatchObject({
      callId: callId(13),
      parts: [{ kind: "mobile", seconds: 61 }],
    });
    // The forwarded minute set aside is let go once charged; the incoming one stays until the end.
    await until(() => t.relay.state.meters.get(callId(13))?.reserved === 129);
    expect(forwardKind("+302103333333")).toBe("landline");
    expect(forwardKind("+306911111111")).toBe("mobile");
    expect(forwardKind("+447700900000")).toBe("mobile");
  });

  test("a charge blackark.uk did not take is held against the balance and sent again later", async () => {
    const t = setup({ balance: 300 });
    await t.desk();
    await t.voice(billedLine, 14);
    t.bank.reachable = false;
    await t.status(billedLine, 14, "completed", 90);
    await until(() => t.relay.state.unsent.length === 1);
    // 300 less the unsent 2 minutes (258) cannot pay a new call's first minute (129).
    t.bank.reachable = true;
    expect(t.relay.state.meters.has(callId(14))).toBe(false);
    expect(await t.voice(billedLine, 15)).toContain('<Reject reason="busy"/>');
    t.asked.length = 0;
    await t.relay.retryCharges();
    expect(t.relay.state.unsent.length).toBe(0);
    expect(t.asked[0]).toMatchObject({
      action: "charge",
      callId: callId(14),
      parts: [{ kind: "incoming", seconds: 90 }],
    });
  });

  test("an unsigned forwarded-leg report is refused", async () => {
    const t = setup({ balance: 10000 });
    const response = await fetch(`${t.base}/twilio/dialed`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        AccountSid: accountSid,
        CallSid: callId(16),
        DialCallDuration: "600",
        To: offlineLine.number,
      }).toString(),
    });
    expect(response.status).toBe(403);
    expect(t.asked).toEqual([]);
  });

  test("what parts of a call cost: whole minutes at each part's rate", () => {
    expect(
      costOf(
        [
          { kind: "incoming", seconds: 75 },
          { kind: "mobile", seconds: 61 },
          { kind: "landline", seconds: 0 },
        ],
        rates,
      ),
    ).toBe(2 * 129 + 2 * 193);
  });
});

describe("outgoing calls on the Bun relay (v0.1.72)", () => {
  async function dialled(
    _t: ReturnType<typeof setup>,
    desk: Awaited<ReturnType<ReturnType<typeof setup>["desk"]>>,
    requestId: string,
    to: string,
  ) {
    desk.send({ type: "dial", requestId, to });
    await until(() =>
      desk.some((m) => m.type === "dial.result" && m.requestId === requestId),
    );
    return desk.find(
      (m) => m.type === "dial.result" && m.requestId === requestId,
    );
  }

  test("dials from the line's number, after the balance, and charges the landline rate", async () => {
    const t = setup({ balance: 10_000 });
    const desk = await t.desk();
    t.asked.length = 0;
    expect(
      await dialled(t, desk, "request-0001", "+302107654321"),
    ).toMatchObject({ ok: true, callId: callId(900) });
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    const form = new URLSearchParams(t.created()[0]?.body ?? "");
    expect(form.get("To")).toBe("+302107654321");
    expect(form.get("From")).toBe(billedLine.number);
    expect(form.get("Twiml")).toContain(
      '<Parameter name="direction" value="outgoing"/>',
    );
    expect(t.relay.state.meters.get(callId(900))?.reserved).toBe(140);
    t.asked.length = 0;
    await t.outgoingStatus(billedLine, 900, "completed", 61);
    await until(() => t.asked.length > 0);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: callId(900),
        parts: [{ kind: "landline", seconds: 61 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 140);
  });

  test("refuses premium-rate and foreign numbers, a first minute it cannot pay, and a third call at once", async () => {
    const t = setup({ balance: 10_000 });
    const desk = await t.desk();
    expect(
      await dialled(t, desk, "request-0002", "+30901234567"),
    ).toMatchObject({ ok: false, reason: "number" });
    expect(
      await dialled(t, desk, "request-0003", "+447700900000"),
    ).toMatchObject({ ok: false, reason: "number" });
    expect(t.created()).toEqual([]);
    await dialled(t, desk, "request-0004", "+306912345678");
    await dialled(t, desk, "request-0005", "+306912345678");
    expect(
      await dialled(t, desk, "request-0006", "+306912345678"),
    ).toMatchObject({ ok: false, reason: "limit-live" });
    const poor = setup({ balance: 139 });
    const poorDesk = await poor.desk();
    expect(
      await dialled(poor, poorDesk, "request-0007", "+302107654321"),
    ).toMatchObject({ ok: false, reason: "balance" });
    expect(poor.created()).toEqual([]);
  });

  test("requests sent together still get at most 2 calls at once", async () => {
    const t = setup({ balance: 10_000 });
    const desk = await t.desk();
    const ids = ["burst-0001", "burst-0002", "burst-0003", "burst-0004"];
    for (const requestId of ids)
      desk.send({ type: "dial", requestId, to: "+306912345678" });
    await until(() =>
      ids.every((id) =>
        desk.some((m) => m.type === "dial.result" && m.requestId === id),
      ),
    );
    const results = ids.map((id) =>
      desk.find((m) => m.type === "dial.result" && m.requestId === id),
    );
    expect(results.filter((r) => r?.ok === true)).toHaveLength(2);
    expect(
      results.filter((r) => r?.ok === false && r.reason === "limit-live"),
    ).toHaveLength(2);
    expect(t.created()).toHaveLength(2);
  });

  test("a line nobody pays for dials nothing", async () => {
    const t = setup({ balance: 10_000 });
    const socket = new WebSocket(`${t.base.replace("http", "ws")}/line`, {
      headers: { authorization: "Bearer trial-line-token" },
    } as never);
    const received: Record<string, unknown>[] = [];
    socket.onmessage = (event) => received.push(JSON.parse(String(event.data)));
    stops.push(() => socket.close());
    await until(() => received.some((m) => m.type === "hello"));
    socket.send(
      JSON.stringify({
        type: "dial",
        requestId: "request-0008",
        to: "+302107654321",
      }),
    );
    await until(() => received.some((m) => m.type === "dial.result"));
    expect(received.find((m) => m.type === "dial.result")).toMatchObject({
      ok: false,
      reason: "not-billed",
    });
    expect(t.created()).toEqual([]);
  });
});
