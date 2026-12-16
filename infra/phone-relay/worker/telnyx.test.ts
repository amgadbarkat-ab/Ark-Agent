/**
 * A Telnyx line on the Workers relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not limited to
 * Twilio), against a stand-in Telnyx API and webhooks signed with a key pair made in the test. The
 * install hears exactly what it hears for a Twilio call. Nothing leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { CALL_SID } from "../core";
import { runCli } from "./cli";
import { adminToken, base, until } from "./harness";
import type { FakeSocket } from "./stand-ins";
import { telnyxCallId } from "./telnyx";
import {
  apiKey,
  ccid,
  connectionId,
  state,
  type TelnyxApiHooks,
  telnyxLine,
  telnyxSetup,
} from "./telnyx-harness";

const caller = "+306912345678";
const made: Awaited<ReturnType<typeof telnyxSetup>>[] = [];
afterEach(() => {
  for (const t of made.splice(0)) {
    t.stop();
    // No caller's number in any log line, in any test.
    expect(t.logs.filter((line) => line.includes("+3069"))).toEqual([]);
  }
});
async function fresh(
  options: Parameters<typeof telnyxSetup>[0] = {},
  hooks: TelnyxApiHooks = {},
) {
  const t = await telnyxSetup(options, hooks);
  made.push(t);
  return t;
}
/** The id the install and blackark.uk know a Telnyx call by. */
const idOf = (call: string) =>
  `CA${createHash("sha256").update(`telnyx:${call}`).digest("hex").slice(0, 32)}`;

async function lineWithInstall(
  t: Awaited<ReturnType<typeof telnyxSetup>>,
  billed = false,
) {
  await t.admin("add", { line: telnyxLine });
  if (billed)
    await t.admin("bill", { name: telnyxLine.name, customerId: "demo-phone" });
  const desk = await t.connectedDesk();
  if (billed)
    await until(() => desk.messages().some((m) => m.type === "phone.balance"));
  return desk;
}

/** Answers the incoming call `n`, opens its stream and starts it; the install hears call.start. */
async function answered(
  t: Awaited<ReturnType<typeof telnyxSetup>>,
  desk: FakeSocket,
  n: number,
) {
  expect((await t.incoming(n, telnyxLine.number)).status).toBe(200);
  const answer = await t.sent(ccid(n), "answer");
  const socket = (await t.media(String(answer.body.stream_url))) as FakeSocket;
  t.start(socket, ccid(n), answer.body.client_state);
  await until(() =>
    desk
      .messages()
      .some((m) => m.type === "call.start" && m.callId === idOf(ccid(n))),
  );
  return { answer, socket };
}

describe("Telnyx's webhooks", () => {
  test("only a webhook Telnyx signed, recently, for BlackArk's Call Control app is taken", async () => {
    const t = await fresh({ billing: false });
    await t.admin("add", { line: telnyxLine });
    const payload = {
      call_control_id: ccid(1),
      direction: "incoming",
      from: caller,
      to: telnyxLine.number,
    };
    // Unsigned, badly signed, signed for another body, stale, from the future: refused.
    expect(
      (await t.webhook("call.initiated", payload, { signature: null })).status,
    ).toBe(403);
    expect(
      (await t.webhook("call.initiated", payload, { signature: "AAAA" }))
        .status,
    ).toBe(403);
    expect(
      (
        await t.webhook("call.initiated", payload, {
          signature: await t.sign(`${Math.floor(Date.now() / 1000)}|{}`),
        })
      ).status,
    ).toBe(403);
    const now = Math.floor(Date.now() / 1000);
    expect(
      (await t.webhook("call.initiated", payload, { timestamp: now - 301 }))
        .status,
    ).toBe(403);
    expect(
      (await t.webhook("call.initiated", payload, { timestamp: now + 301 }))
        .status,
    ).toBe(403);
    // Signed, but for another Call Control app: refused too.
    expect(
      (
        await t.webhook("call.initiated", {
          ...payload,
          connection_id: "999",
        })
      ).status,
    ).toBe(403);
    expect(t.api).toEqual([]);
    expect((await t.webhook("call.initiated", payload)).status).toBe(200);
    expect(t.commands(ccid(1))).toEqual(["answer"]);
  });

  test("until Telnyx is set up, only its routes wait (503); a Twilio line is unaffected", async () => {
    const t = await fresh({ billing: false });
    t.env.TELNYX_PUBLIC_KEY = "";
    expect(
      (await t.relay("/telnyx/webhook", { method: "POST", body: "{}" })).status,
    ).toBe(503);
    expect((await t.relay("/health")).status).toBe(200);
  });

  test("a Telnyx call's id is CA + 32 hex of SHA-256 of telnyx:<id>, the same every time, never a Twilio id", async () => {
    const id = await telnyxCallId(ccid(7));
    expect(id).toBe(idOf(ccid(7)));
    expect(CALL_SID.test(id)).toBe(true);
    expect(await telnyxCallId(ccid(7))).toBe(id);
    expect(await telnyxCallId(ccid(8))).not.toBe(id);
    // A Twilio CallSid given as a Telnyx id becomes another id: it cannot replay a Twilio call.
    const twilioSid = `CA${"a".repeat(32)}`;
    expect(await telnyxCallId(twilioSid)).not.toBe(twilioSid);
  });

  test("a number that is no Telnyx line here hears the Greek sorry, then the call ends", async () => {
    const t = await fresh({ billing: false });
    // A Twilio line's number on a Telnyx webhook is not a Telnyx line either.
    await t.admin("add", {
      line: { ...telnyxLine, provider: undefined },
    });
    await t.incoming(2, telnyxLine.number);
    // Telnyx speaks only on an answered call: the sentence waits for call.answered.
    await t.sent(ccid(2), "answer");
    expect(t.commands(ccid(2))).toEqual(["answer"]);
    await t.pickUp(ccid(2));
    const speak = await t.sent(ccid(2), "speak");
    expect(t.commands(ccid(2))).toEqual(["answer", "speak"]);
    expect(String(speak.body.payload)).toContain(
      "Λυπούμαστε, η γραμμή δεν είναι διαθέσιμη",
    );
    expect(speak.body.voice).toBe("Azure.el-GR-AthinaNeural");
    // When the sentence ends, so does the call.
    await t.webhook("call.speak.ended", {
      call_control_id: ccid(2),
      client_state: speak.body.client_state,
      status: "completed",
    });
    expect(t.commands(ccid(2))).toEqual(["answer", "speak", "hangup"]);
    expect(t.api.every((entry) => entry.auth === `Bearer ${apiKey}`)).toBe(
      true,
    );
  });

  test("with no install connected, the call is answered and put through to the line's fallback", async () => {
    const t = await fresh({ billing: false });
    await t.admin("add", { line: telnyxLine });
    await t.incoming(3, telnyxLine.number);
    await t.pickUp(ccid(3));
    const transfer = await t.sent(ccid(3), "transfer");
    expect(t.commands(ccid(3))).toEqual(["answer", "transfer"]);
    expect(transfer.body).toMatchObject({
      to: telnyxLine.fallback,
      from: telnyxLine.number,
    });
    expect(state(String(transfer.body.target_leg_client_state))).toEqual({
      l: telnyxLine.name,
      fwd: idOf(ccid(3)),
    });
  });
});

describe("a Telnyx call carried to the install", () => {
  test("answered with a bidirectional μ-law stream; the install hears what it hears for Twilio; audio both ways; the key works once", async () => {
    const t = await fresh({ billing: false });
    const desk = await lineWithInstall(t);
    await t.incoming(10, telnyxLine.number);
    const answer = await t.sent(ccid(10), "answer");
    expect(answer.body).toMatchObject({
      stream_url: `wss://blackark-phone.example.workers.dev/telnyx/media/${telnyxLine.name}`,
      stream_track: "inbound_track",
      stream_codec: "PCMU",
      stream_bidirectional_mode: "rtp",
      stream_bidirectional_codec: "PCMU",
      enable_reconnect: false,
    });
    const cs = state(String(answer.body.client_state));
    expect(cs.l).toBe(telnyxLine.name);
    expect(typeof cs.k).toBe("string");

    // A stream with a made-up key is closed; so is one whose upgrade is badly signed.
    const stranger = (await t.media(
      String(answer.body.stream_url),
    )) as FakeSocket;
    t.start(
      stranger,
      ccid(10),
      Buffer.from(
        JSON.stringify({ l: telnyxLine.name, k: "made-up" }),
      ).toString("base64"),
    );
    await until(() => stranger.readyState === 3);
    const forged = await t.media(String(answer.body.stream_url), "AAAA");
    expect((forged as Response).status).toBe(403);

    const socket = (await t.media(
      String(answer.body.stream_url),
    )) as FakeSocket;
    t.start(socket, ccid(10), answer.body.client_state);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: idOf(ccid(10)),
      from: caller,
      to: telnyxLine.number,
    });

    // The key is single use.
    const again = (await t.media(String(answer.body.stream_url))) as FakeSocket;
    t.start(again, ccid(10), answer.body.client_state);
    await until(() => again.readyState === 3);

    socket.send(
      JSON.stringify({
        event: "media",
        sequence_number: "4",
        stream_id: "stream-1",
        media: {
          track: "inbound",
          chunk: "2",
          timestamp: "5",
          payload: "AAAA",
        },
      }),
    );
    await until(() => desk.messages().some((m) => m.type === "media"));
    expect(desk.messages().find((m) => m.type === "media")).toEqual({
      type: "media",
      callId: idOf(ccid(10)),
      payload: "AAAA",
    });
    socket.send(
      JSON.stringify({
        event: "dtmf",
        stream_id: "stream-1",
        dtmf: { digit: "5" },
      }),
    );
    await until(() => desk.messages().some((m) => m.type === "dtmf"));
    desk.send(
      JSON.stringify({
        type: "media",
        callId: idOf(ccid(10)),
        payload: "BBBB",
      }),
    );
    desk.send(JSON.stringify({ type: "clear", callId: idOf(ccid(10)) }));
    desk.send(
      JSON.stringify({ type: "mark", callId: idOf(ccid(10)), name: "m1" }),
    );
    await until(() => socket.messages().length >= 3);
    expect(socket.messages()).toEqual([
      { event: "media", media: { payload: "BBBB" } },
      { event: "clear" },
      { event: "mark", mark: { name: "m1" } },
    ]);

    // The hand-over: the stream stops, the call goes to the line's own fallback, never a number
    // the install sent.
    desk.send(
      JSON.stringify({
        type: "transfer",
        callId: idOf(ccid(10)),
        to: "+15550000000",
      }),
    );
    const transfer = await t.sent(ccid(10), "transfer");
    expect(t.commands(ccid(10))).toEqual([
      "answer",
      "streaming_stop",
      "transfer",
    ]);
    expect(transfer.body.to).toBe(telnyxLine.fallback);
    expect(JSON.stringify(t.api)).not.toContain("15550000000");

    socket.send(JSON.stringify({ event: "stop", stream_id: "stream-1" }));
    await until(() => desk.messages().some((m) => m.type === "call.end"));
  });

  test("a stream that is not μ-law 8 kHz is refused and the caller is put through", async () => {
    const t = await fresh({ billing: false });
    const desk = await lineWithInstall(t);
    await t.incoming(11, telnyxLine.number);
    const answer = await t.sent(ccid(11), "answer");
    const socket = (await t.media(
      String(answer.body.stream_url),
    )) as FakeSocket;
    t.start(socket, ccid(11), answer.body.client_state, "OPUS");
    await until(() => socket.readyState === 3);
    await t.webhook("streaming.stopped", {
      call_control_id: ccid(11),
      client_state: answer.body.client_state,
    });
    await t.sent(ccid(11), "transfer");
    expect(desk.messages().some((m) => m.type === "call.start")).toBe(false);
  });

  test("when the install drops mid-call, the caller goes to the fallback", async () => {
    const t = await fresh({ billing: false });
    const desk = await lineWithInstall(t);
    await answered(t, desk, 12);
    desk.close(1006, "gone");
    const transfer = await t.sent(ccid(12), "transfer");
    expect(transfer.body.to).toBe(telnyxLine.fallback);
  });

  test("the install's hang-up ends the call", async () => {
    const t = await fresh({ billing: false });
    const desk = await lineWithInstall(t);
    await answered(t, desk, 13);
    desk.send(JSON.stringify({ type: "hangup", callId: idOf(ccid(13)) }));
    await t.sent(ccid(13), "hangup");
  });
});

describe("a billed Telnyx line", () => {
  test("a balance that cannot pay a first minute: rejected as busy, never answered", async () => {
    const t = await fresh({ balance: 128 });
    await lineWithInstall(t, true);
    await t.incoming(20, telnyxLine.number);
    const reject = await t.sent(ccid(20), "reject");
    expect(reject.body).toMatchObject({ cause: "USER_BUSY" });
    expect(t.commands(ccid(20))).toEqual(["reject"]);
  });

  test("charged at the end, its incoming seconds under its own id; a repeated webhook is not charged twice", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const { answer } = await answered(t, desk, 21);
    const at = Date.now();
    await t.webhook(
      "call.answered",
      { call_control_id: ccid(21), client_state: answer.body.client_state },
      { at },
    );
    t.asked.length = 0;
    const hangup = {
      call_control_id: ccid(21),
      client_state: answer.body.client_state,
      hangup_cause: "normal_clearing",
      hangup_source: "caller",
    };
    expect(
      (await t.webhook("call.hangup", hangup, { at: at + 75_000, id: "h-21" }))
        .status,
    ).toBe(200);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: idOf(ccid(21)),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 129);
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.status" && m.duration === 75),
    ).toBe(true);
    // Telnyx sends it again (a retry): nothing more is charged.
    await t.webhook("call.hangup", hangup, { at: at + 75_000, id: "h-21" });
    expect(t.asked.length).toBe(1);
  });

  test("if Telnyx's call.answered is lost, the call is charged from the relay's own answer", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const { answer } = await answered(t, desk, 25);
    t.asked.length = 0;
    await t.webhook(
      "call.hangup",
      {
        call_control_id: ccid(25),
        client_state: answer.body.client_state,
        hangup_cause: "normal_clearing",
      },
      { at: Date.now() + 30_000 },
    );
    expect(t.asked).toMatchObject([
      { callId: idOf(ccid(25)), parts: [{ kind: "incoming", seconds: 30 }] },
    ]);
  });

  test("an unanswered call is not charged", async () => {
    const t = await fresh({ balance: 10_000 });
    await lineWithInstall(t, true);
    await t.incoming(22, telnyxLine.number);
    const answer = await t.sent(ccid(22), "answer");
    t.asked.length = 0;
    await t.webhook("call.hangup", {
      call_control_id: ccid(22),
      client_state: answer.body.client_state,
      hangup_cause: "originator_cancel",
    });
    expect(t.asked).toEqual([]);
  });

  test("put through: the forwarded leg is charged at its rate, then the caller's call ends and its incoming seconds are charged", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const { answer } = await answered(t, desk, 23);
    const at = Date.now();
    await t.webhook(
      "call.answered",
      { call_control_id: ccid(23), client_state: answer.body.client_state },
      { at },
    );
    desk.send(JSON.stringify({ type: "transfer", callId: idOf(ccid(23)) }));
    const transfer = await t.sent(ccid(23), "transfer");
    const leg = transfer.body.target_leg_client_state;
    await t.webhook(
      "call.answered",
      { call_control_id: "v3:forwarded-leg", client_state: leg },
      { at: at + 10_000 },
    );
    t.asked.length = 0;
    await t.webhook(
      "call.hangup",
      {
        call_control_id: "v3:forwarded-leg",
        client_state: leg,
        hangup_cause: "normal_clearing",
      },
      { at: at + 71_000 },
    );
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: idOf(ccid(23)),
        parts: [{ kind: "mobile", seconds: 61 }],
      },
    ]);
    // As Twilio's <Dial> ends the call when the forwarded leg ends.
    await t.sent(ccid(23), "hangup");
    await t.webhook(
      "call.hangup",
      {
        call_control_id: ccid(23),
        client_state: answer.body.client_state,
        hangup_cause: "normal_clearing",
      },
      { at: at + 75_000 },
    );
    expect(t.asked.at(-1)).toMatchObject({
      parts: [{ kind: "incoming", seconds: 75 }],
    });
    expect(t.bank.balance).toBe(10_000 - 2 * 193 - 2 * 129);
  });

  test("a leg that names a call this line does not have is ignored", async () => {
    const t = await fresh({ balance: 10_000 });
    await lineWithInstall(t, true);
    t.asked.length = 0;
    const leg = Buffer.from(
      JSON.stringify({ l: telnyxLine.name, fwd: idOf(ccid(99)) }),
    ).toString("base64");
    await t.webhook("call.answered", {
      call_control_id: "v3:x",
      client_state: leg,
    });
    await t.webhook("call.hangup", {
      call_control_id: "v3:x",
      client_state: leg,
      hangup_cause: "normal_clearing",
    });
    expect(t.asked).toEqual([]);
    expect(t.api).toEqual([]);
  });

  test("the next minute that cannot be paid: the stream stops, one Greek sentence, and the call is hung up even if Telnyx never says the sentence ended", async () => {
    // 300 pays two minutes at 129 (258), not a third.
    const t = await fresh({
      balance: 300,
      timing: { minuteMs: 300, marginMs: 100 },
    });
    const desk = await lineWithInstall(t, true);
    await answered(t, desk, 24);
    const speak = await t.sent(ccid(24), "speak");
    expect(String(speak.body.payload)).toContain(
      "Ο διαθέσιμος χρόνος της γραμμής τελείωσε",
    );
    expect(state(String(speak.body.client_state)).bye).toBe(1);
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.ending" && m.callId === idOf(ccid(24))),
    ).toBe(true);
    await t.sent(ccid(24), "hangup");
    expect(t.commands(ccid(24))).toEqual([
      "answer",
      "streaming_stop",
      "speak",
      "hangup",
    ]);
  });
});

describe("outgoing calls on a Telnyx line", () => {
  const dial = (desk: FakeSocket, requestId: string, to: string) =>
    desk.send(JSON.stringify({ type: "dial", requestId, to }));
  async function result(desk: FakeSocket, requestId: string) {
    await until(() =>
      desk
        .messages()
        .some((m) => m.type === "dial.result" && m.requestId === requestId),
    );
    return desk
      .messages()
      .find((m) => m.type === "dial.result" && m.requestId === requestId);
  }

  test("dialled through Telnyx from the line's own number, streamed to the install, charged at the landline rate", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    dial(desk, "request-0001", "+302107654321");
    const answer = await result(desk, "request-0001");
    const placed = t.api.find((entry) => entry.action === "dial");
    expect(placed?.body).toMatchObject({
      connection_id: connectionId,
      to: "+302107654321",
      from: telnyxLine.number,
      timeout_secs: 30,
      time_limit_secs: 900,
      stream_url: `wss://blackark-phone.example.workers.dev/telnyx/media/${telnyxLine.name}`,
      stream_bidirectional_mode: "rtp",
      stream_codec: "PCMU",
      enable_reconnect: false,
      command_id: "request-0001",
    });
    const call = placed?.call ?? "";
    expect(answer).toMatchObject({ ok: true, callId: idOf(call) });
    const socket = (await t.media(
      String(placed?.body.stream_url),
    )) as FakeSocket;
    t.start(socket, call, placed?.body.client_state);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toMatchObject({
      callId: idOf(call),
      direction: "outgoing",
      requestId: "request-0001",
    });
    const at = Date.now();
    await t.webhook(
      "call.answered",
      { call_control_id: call, client_state: placed?.body.client_state },
      { at },
    );
    t.asked.length = 0;
    await t.webhook(
      "call.hangup",
      {
        call_control_id: call,
        client_state: placed?.body.client_state,
        hangup_cause: "normal_clearing",
      },
      { at: at + 61_000 },
    );
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: idOf(call),
        parts: [{ kind: "landline", seconds: 61 }],
      },
    ]);
  });

  test("an outgoing call ends with its stream, as Twilio's <Hangup/> after <Connect>", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    dial(desk, "request-0009", "+306912345678");
    await result(desk, "request-0009");
    const placed = t.api.find((entry) => entry.action === "dial");
    await t.webhook("streaming.stopped", {
      call_control_id: placed?.call,
      client_state: placed?.body.client_state,
    });
    await t.sent(placed?.call ?? "", "hangup");
  });

  test("refused before Telnyx is asked: premium number, balance, blackark.uk down, Telnyx not set up; one call per request id", async () => {
    const t = await fresh({ balance: 139 });
    const desk = await lineWithInstall(t, true);
    dial(desk, "refused-0001", "+30901234567");
    expect(await result(desk, "refused-0001")).toMatchObject({
      ok: false,
      reason: "number",
    });
    dial(desk, "refused-0002", "+302107654321");
    expect(await result(desk, "refused-0002")).toMatchObject({
      ok: false,
      reason: "balance",
    });
    t.bank.balance = 10_000;
    t.bank.reachable = false;
    dial(desk, "refused-0003", "+302107654321");
    expect(await result(desk, "refused-0003")).toMatchObject({
      ok: false,
      reason: "unreachable",
    });
    t.bank.reachable = true;
    t.env.TELNYX_API_KEY = "";
    dial(desk, "refused-0004", "+302107654321");
    expect(await result(desk, "refused-0004")).toMatchObject({
      ok: false,
      reason: "unavailable",
    });
    expect(t.api).toEqual([]);
    t.env.TELNYX_API_KEY = apiKey;
    dial(desk, "request-0005", "+302107654321");
    expect(await result(desk, "request-0005")).toMatchObject({ ok: true });
    dial(desk, "request-0005", "+302107654321");
    await until(
      () =>
        desk
          .messages()
          .filter(
            (m) => m.type === "dial.result" && m.requestId === "request-0005",
          ).length === 2,
    );
    expect(t.api.filter((entry) => entry.action === "dial")).toHaveLength(1);
  });
});

describe("the CLI and a Telnyx line", () => {
  test("add-line --provider telnyx, provider-line, and lines shows the provider", async () => {
    const t = await fresh({ billing: false });
    const run = async (...args: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(
        args,
        { out: (line) => out.push(line), err: (line) => err.push(line) },
        {
          relayUrl: base,
          adminToken,
          fetch: (input, init) =>
            t.worker.fetch(new Request(input, init), t.env),
        },
      );
      return { code, out, err };
    };
    expect(
      (
        await run(
          "add-line",
          "telnyx-shop",
          "+302102222222",
          "+306922222222",
          "--provider",
          "telnyx",
        )
      ).code,
    ).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("\ton Telnyx");
    expect((await run("provider-line", "telnyx-shop", "twilio")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).not.toContain("Telnyx");
    expect((await run("provider-line", "telnyx-shop", "telnyx")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("\ton Telnyx");
    expect((await run("provider-line", "telnyx-shop", "acme")).code).toBe(1);
    expect(
      (await run("add-line", "x-shop", "+302103333333", "--provider", "acme"))
        .code,
    ).toBe(1);
    // A Telnyx call now reaches the line.
    await t.incoming(40, "+302102222222");
    await t.pickUp(ccid(40));
    expect(t.commands(ccid(40))).toEqual(["answer", "transfer"]);
  });
});

// ---- the Security Engineer's findings on Telnyx (T1–T4, 16 Dec 2026) ---------------------------

type T = Awaited<ReturnType<typeof telnyxSetup>>;

/** What blackark.uk was asked to charge for one call: each request's parts. */
const charges = (t: T, callId: string) =>
  t.asked
    .filter((asked) => asked.action === "charge" && asked.callId === callId)
    .map((asked) => asked.parts);

/** The install asks for an outgoing call; the Telnyx command that placed it. */
async function placeCall(t: T, desk: FakeSocket, requestId: string) {
  desk.send(JSON.stringify({ type: "dial", requestId, to: "+302107654321" }));
  await until(() =>
    desk
      .messages()
      .some((m) => m.type === "dial.result" && m.requestId === requestId),
  );
  const result = desk
    .messages()
    .find((m) => m.type === "dial.result" && m.requestId === requestId);
  expect(result).toMatchObject({ ok: true });
  const placed = t.api.find(
    (entry) => entry.action === "dial" && entry.body.command_id === requestId,
  );
  if (!placed) throw new Error("not placed");
  return placed;
}

/** Telnyx's webhook for one call, with the client_state the relay last gave it. */
const on = (
  t: T,
  type: string,
  call: string,
  clientState: unknown,
  at: number,
  extra: Record<string, unknown> = {},
) =>
  t.webhook(
    type,
    { call_control_id: call, client_state: clientState, ...extra },
    { at },
  );

describe("T1: every answered Telnyx call is charged once, whatever happens to call.answered", () => {
  test("an outgoing call whose call.answered is lost is charged from its verified stream start", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const placed = await placeCall(t, desk, "lost-answer-01");
    const socket = (await t.media(
      String(placed.body.stream_url),
    )) as FakeSocket;
    t.start(socket, placed.call, placed.body.client_state);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.asked.length = 0;
    await on(
      t,
      "call.hangup",
      placed.call,
      placed.body.client_state,
      Date.now() + 61_000,
      { hangup_cause: "normal_clearing" },
    );
    expect(charges(t, idOf(placed.call))).toEqual([
      [{ kind: "landline", seconds: 61 }],
    ]);
    // call.answered arriving late changes nothing: the call is charged already.
    await on(
      t,
      "call.answered",
      placed.call,
      placed.body.client_state,
      Date.now() - 1000,
    );
    expect(charges(t, idOf(placed.call))).toHaveLength(1);
  });

  test("a hang-up that arrives before the answer: charged when the answer comes, and only then, once", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const placed = await placeCall(t, desk, "out-of-order-01");
    const at = Date.now();
    t.asked.length = 0;
    await on(
      t,
      "call.hangup",
      placed.call,
      placed.body.client_state,
      at + 61_000,
      {
        hangup_cause: "normal_clearing",
      },
    );
    expect(charges(t, idOf(placed.call))).toEqual([]);
    await on(t, "call.answered", placed.call, placed.body.client_state, at);
    expect(charges(t, idOf(placed.call))).toEqual([
      [{ kind: "landline", seconds: 61 }],
    ]);
    // Telnyx sends both again under new event ids: nothing more.
    await on(t, "call.answered", placed.call, placed.body.client_state, at);
    await on(
      t,
      "call.hangup",
      placed.call,
      placed.body.client_state,
      at + 61_000,
      {
        hangup_cause: "normal_clearing",
      },
    );
    expect(charges(t, idOf(placed.call))).toHaveLength(1);
    expect(
      desk
        .messages()
        .some(
          (m) =>
            m.type === "call.status" &&
            m.callId === idOf(placed.call) &&
            m.status === "completed" &&
            m.duration === 61,
        ),
    ).toBe(true);
  });

  test("call.answered arriving while the relay still waits for Telnyx to take the call is kept, and the call charged", async () => {
    let answeredAt = 0;
    let t: T | undefined;
    t = await fresh(
      { balance: 10_000 },
      {
        onDial: async (call, body) => {
          answeredAt = Date.now();
          await t?.webhook(
            "call.answered",
            { call_control_id: call, client_state: body.client_state },
            { at: answeredAt },
          );
        },
      },
    );
    const desk = await lineWithInstall(t, true);
    const placed = await placeCall(t, desk, "early-answer-01");
    t.asked.length = 0;
    await on(
      t,
      "call.hangup",
      placed.call,
      placed.body.client_state,
      answeredAt + 61_000,
      { hangup_cause: "normal_clearing" },
    );
    expect(charges(t, idOf(placed.call))).toEqual([
      [{ kind: "landline", seconds: 61 }],
    ]);
  });

  test("the answer and the hang-up both arriving while the relay waits for Telnyx: charged once the call is stored", async () => {
    let t: T | undefined;
    t = await fresh(
      { balance: 10_000 },
      {
        onDial: async (call, body) => {
          const at = Date.now();
          const payload = {
            call_control_id: call,
            client_state: body.client_state,
          };
          await t?.webhook("call.answered", payload, { at });
          await t?.webhook(
            "call.hangup",
            { ...payload, hangup_cause: "normal_clearing" },
            { at: at + 42_000 },
          );
        },
      },
    );
    const desk = await lineWithInstall(t, true);
    t.asked.length = 0;
    const placed = await placeCall(t, desk, "early-both-0001");
    await until(() => charges(t as T, idOf(placed.call)).length > 0);
    expect(charges(t, idOf(placed.call))).toEqual([
      [{ kind: "landline", seconds: 42 }],
    ]);
    // The ended call is no longer live: another call can be placed.
    await placeCall(t, desk, "early-both-0002");
  });

  /** A billed incoming call, answered at `at` and put through; the forwarded leg's client_state. */
  async function forwarded(t: T, desk: FakeSocket, n: number, at: number) {
    const { answer } = await answered(t, desk, n);
    await on(t, "call.answered", ccid(n), answer.body.client_state, at);
    desk.send(JSON.stringify({ type: "transfer", callId: idOf(ccid(n)) }));
    const transfer = await t.sent(ccid(n), "transfer");
    return {
      answer,
      parentState: transfer.body.client_state,
      leg: transfer.body.target_leg_client_state,
    };
  }

  test("a forwarded leg whose call.answered is lost is charged from Telnyx's call.bridged", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const at = Date.now();
    const { leg } = await forwarded(t, desk, 80, at);
    await on(t, "call.bridged", "v3:leg-80", leg, at + 10_000);
    t.asked.length = 0;
    await on(t, "call.hangup", "v3:leg-80", leg, at + 71_000, {
      hangup_cause: "normal_clearing",
    });
    expect(charges(t, idOf(ccid(80)))).toEqual([
      [{ kind: "mobile", seconds: 61 }],
    ]);
  });

  test("a forwarded leg that hangs up before any answer of it arrives: charged from the call's own call.bridged, once", async () => {
    const t = await fresh({ balance: 10_000 });
    const desk = await lineWithInstall(t, true);
    const at = Date.now();
    const { leg, parentState } = await forwarded(t, desk, 81, at);
    t.asked.length = 0;
    await on(t, "call.hangup", "v3:leg-81", leg, at + 71_000, {
      hangup_cause: "normal_clearing",
    });
    expect(charges(t, idOf(ccid(81)))).toEqual([]);
    // The caller's own leg reports the bridge late; that is the answer time.
    await on(t, "call.bridged", ccid(81), parentState, at + 10_000);
    expect(charges(t, idOf(ccid(81)))).toEqual([
      [{ kind: "mobile", seconds: 61 }],
    ]);
    // The leg's own answer arriving later still is not charged again.
    await on(t, "call.answered", "v3:leg-81", leg, at + 9_000);
    await on(t, "call.bridged", "v3:leg-81", leg, at + 10_000);
    expect(charges(t, idOf(ccid(81)))).toHaveLength(1);
  });
});

describe("T2: TELNYX_REQUIRE_MEDIA_SIGNATURE", () => {
  async function streamUrl(t: T, n: number) {
    await lineWithInstall(t);
    await t.incoming(n, telnyxLine.number);
    return String((await t.sent(ccid(n), "answer")).body.stream_url);
  }

  test('unset or "false": an unsigned upgrade still reaches the line, a badly signed one does not', async () => {
    const t = await fresh({ billing: false });
    const url = await streamUrl(t, 90);
    expect((await t.media(url, null)) instanceof Response).toBe(false);
    t.env.TELNYX_REQUIRE_MEDIA_SIGNATURE = "false";
    expect((await t.media(url, null)) instanceof Response).toBe(false);
    expect(((await t.media(url, "AAAA")) as Response).status).toBe(403);
  });

  test('"true": an upgrade without a valid Telnyx signature is refused; a signed one is carried', async () => {
    const t = await fresh({
      billing: false,
      env: { TELNYX_REQUIRE_MEDIA_SIGNATURE: "true" },
    });
    const url = await streamUrl(t, 91);
    expect(((await t.media(url, null)) as Response).status).toBe(403);
    expect(((await t.media(url, "AAAA")) as Response).status).toBe(403);
    expect((await t.media(url)) instanceof Response).toBe(false);
  });
});

describe("T3: the hang-up after a last sentence is sent until Telnyx says the call ended", () => {
  const hangups = (t: T, call: string) =>
    t.commands(call).filter((action) => action === "hangup").length;

  test("after the time-up sentence, the hang-up is sent again on the alarm until call.hangup arrives", async () => {
    const t = await fresh({
      balance: 300,
      timing: { minuteMs: 300, marginMs: 100 },
    });
    const desk = await lineWithInstall(t, true);
    const { answer } = await answered(t, desk, 95);
    await until(() => hangups(t, ccid(95)) >= 3, 3000);
    await on(t, "call.hangup", ccid(95), answer.body.client_state, Date.now(), {
      hangup_cause: "normal_clearing",
    });
    await Bun.sleep(50);
    const sent = hangups(t, ccid(95));
    await Bun.sleep(400);
    expect(hangups(t, ccid(95))).toBe(sent);
  });

  test("the sorry for a number that is no line has the same backstop", async () => {
    const t = await fresh({
      billing: false,
      timing: { minuteMs: 300, marginMs: 100 },
    });
    await t.incoming(96, "+302109999999");
    await t.pickUp(ccid(96));
    const speak = await t.sent(ccid(96), "speak");
    // Telnyx never reports that the sentence ended: the call is hung up all the same, again and again.
    await until(() => hangups(t, ccid(96)) >= 2, 3000);
    await on(t, "call.hangup", ccid(96), speak.body.client_state, Date.now(), {
      hangup_cause: "normal_clearing",
    });
    await Bun.sleep(50);
    const sent = hangups(t, ccid(96));
    await Bun.sleep(400);
    expect(hangups(t, ccid(96))).toBe(sent);
    // A repeated call.answered does not say the sorry again.
    await t.pickUp(ccid(96));
    expect(t.commands(ccid(96)).filter((a) => a === "speak")).toHaveLength(1);
  });
});

describe("hardening: Telnyx's API", () => {
  test("every request with the key refuses to follow a redirect, and a 3xx counts as a failure", async () => {
    const t = await fresh(
      { balance: 10_000 },
      {
        reply: (entry) =>
          entry.action === "dial"
            ? new Response(null, {
                status: 302,
                headers: { location: "https://elsewhere.example/" },
              })
            : undefined,
      },
    );
    const desk = await lineWithInstall(t, true);
    await t.incoming(97, telnyxLine.number);
    await t.sent(ccid(97), "answer");
    desk.send(
      JSON.stringify({
        type: "dial",
        requestId: "redirected-001",
        to: "+302107654321",
      }),
    );
    await until(() =>
      desk
        .messages()
        .some(
          (m) => m.type === "dial.result" && m.requestId === "redirected-001",
        ),
    );
    expect(
      desk
        .messages()
        .find(
          (m) => m.type === "dial.result" && m.requestId === "redirected-001",
        ),
    ).toMatchObject({ ok: false, reason: "failed" });
    expect(t.api.length).toBeGreaterThan(1);
    expect(t.api.every((entry) => entry.redirect === "manual")).toBe(true);
  });
});
