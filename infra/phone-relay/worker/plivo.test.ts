/**
 * Plivo on the Workers relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not limited to Twilio),
 * under `bun test` against stand-ins for the runtime, blackark.uk and Plivo's API. Nothing leaves this
 * machine. The install's side is the same as for a Twilio call: the same messages, the same audio.
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { Line } from "../core";
import { runCli } from "./cli";
import {
  accountSid,
  adminToken,
  authToken,
  base,
  caller,
  callId,
  demoLine,
  hmacSha1,
  plivoAuthId,
  plivoUuid,
  until,
} from "./harness";
import {
  plivoCallId,
  plivoNumber,
  plivoSignatureBase,
  verifyPlivoSignature,
} from "./plivo";
import { plivoBody, plivoSetup, plivoSigned } from "./plivo-harness";
import { FakeSocket } from "./stand-ins";

const made: ReturnType<typeof plivoSetup>[] = [];
afterEach(() => {
  for (const t of made.splice(0)) {
    t.stop();
    // No caller's number in any log line, in any test, in either way Plivo writes it.
    expect(
      t.logs.filter((line) => line.includes("3069") || line.includes("+3069")),
    ).toEqual([]);
  }
});
function fresh(options: Parameters<typeof plivoSetup>[0] = {}) {
  const t = plivoSetup(options);
  made.push(t);
  return t;
}

const plivoLine: Line = {
  ...demoLine,
  name: "plivo-shop",
  number: "+302102222222",
  fallback: "+306922222222",
  provider: "plivo",
};

async function withLine(
  t: ReturnType<typeof plivoSetup>,
  line: Line = plivoLine,
) {
  expect((await t.admin("add", { line })).status).toBe(200);
}

/** The call id the install sees for a Plivo call. */
const idOf = (n: number) => plivoCallId(plivoUuid(n));

describe("Plivo's signature (X-Plivo-Signature-V3)", () => {
  test("is checked as Plivo documents it: URL, '?', sorted fields as name+value, '.', nonce; any of a comma-separated list", async () => {
    const url = `${base}/plivo/answer`;
    const params = { To: "302101234567", CallUUID: "u-1", From: "3069" };
    expect(plivoSignatureBase(url, params)).toBe(
      `${url}?CallUUIDu-1From3069To302101234567`,
    );
    // No fields (a stream's WebSocket): the URL alone.
    expect(plivoSignatureBase(url, {})).toBe(url);
    const good = plivoSigned(url, params, "n1", "tok");
    expect(await verifyPlivoSignature("tok", url, params, "n1", good)).toBe(
      true,
    );
    // Two active auth tokens: Plivo sends both signatures.
    expect(
      await verifyPlivoSignature("tok", url, params, "n1", `xxxx,${good}`),
    ).toBe(true);
    expect(await verifyPlivoSignature("tok", url, params, "n2", good)).toBe(
      false,
    );
    expect(await verifyPlivoSignature("other", url, params, "n1", good)).toBe(
      false,
    );
    expect(
      await verifyPlivoSignature(
        "tok",
        url,
        { ...params, To: "302109999999" },
        "n1",
        good,
      ),
    ).toBe(false);
    expect(await verifyPlivoSignature("tok", url, params, "", good)).toBe(
      false,
    );
  });

  test("an unsigned, badly signed or nonce-less webhook is refused, and nothing reaches the line", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const desk = await t.connectedDesk();
    const params = {
      CallUUID: plivoUuid(1),
      From: "306912345678",
      To: "302102222222",
      Direction: "inbound",
    };
    expect((await t.plivoPost("/plivo/answer", params, null)).status).toBe(403);
    expect((await t.plivoPost("/plivo/answer", params, "bad")).status).toBe(
      403,
    );
    // Signed with another account's token.
    expect(
      (
        await t.plivoPost(
          "/plivo/answer",
          params,
          plivoSigned(`${base}/plivo/answer`, params, "n-x", "someone-else"),
          "n-x",
        )
      ).status,
    ).toBe(403);
    // Signed, then a field changed on the way.
    const signature = plivoSigned(`${base}/plivo/answer`, params, "n-y");
    expect(
      (
        await t.plivoPost(
          "/plivo/answer",
          { ...params, To: "302101234567" },
          signature,
          "n-y",
        )
      ).status,
    ).toBe(403);
    // A field given twice is not something Plivo signs: refused.
    const twice = await t.relay("/plivo/answer", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-plivo-signature-v3-nonce": "n-z",
        "x-plivo-signature-v3": plivoSigned(
          `${base}/plivo/answer`,
          params,
          "n-z",
        ),
      },
      body: `${new URLSearchParams(params).toString()}&To=302102222222`,
    });
    expect(twice.status).toBe(403);
    // The hang-up and the other callbacks are held to the same rule.
    expect(
      (
        await t.plivoPost(
          "/plivo/hangup",
          { ...params, CallStatus: "completed", Duration: "60" },
          null,
        )
      ).status,
    ).toBe(403);
    expect(
      (await t.plivoPost("/plivo/next/forward/plivo-shop", params, "bad"))
        .status,
    ).toBe(403);
    expect(
      (await t.plivoPost("/plivo/dialed/plivo-shop", params, null)).status,
    ).toBe(403);
    expect(
      desk
        .messages()
        .filter((m) => !["hello", "phone.unbilled"].includes(String(m.type))),
    ).toEqual([]);
  });

  test("Plivo's routes wait for its auth id and token", async () => {
    const t = fresh({ billing: false, plivo: false });
    expect((await t.relay("/plivo/answer", { method: "POST" })).status).toBe(
      503,
    );
  });

  test("the stream's WebSocket must carry Plivo's signature of the stream URL", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    await t.connectedDesk();
    const xml = await t.answer(plivoLine, 2);
    const refused = (await t.plivoMedia(xml, false)) as Response;
    expect(refused.status).toBe(403);
  });
});

describe("the call id the install sees", () => {
  test("is CA + 32 hex (what blackark.uk takes), the same every time for a call, and different per call", async () => {
    const a = await plivoCallId(plivoUuid(1));
    expect(a).toMatch(/^CA[0-9a-f]{32}$/);
    expect(await plivoCallId(plivoUuid(1))).toBe(a);
    expect(await plivoCallId(plivoUuid(2))).not.toBe(a);
    // Not the UUID's own hex: a Plivo id is never one Twilio could also have made from it.
    expect(a).not.toBe(`CA${plivoUuid(1).replace(/-/g, "")}`);
    // Upper-case UUIDs are the same call.
    expect(await plivoCallId(plivoUuid(1).toUpperCase())).toBe(a);
    expect(await plivoCallId("not-a-uuid")).toBe("");
  });

  test("Plivo's numbers, written with or without +, are read as E.164", () => {
    expect(plivoNumber("302102222222")).toBe("+302102222222");
    expect(plivoNumber("+302102222222")).toBe("+302102222222");
    expect(plivoNumber("sip:someone@example.com")).toBe("");
    expect(plivoNumber("")).toBe("");
  });
});

describe("an incoming Plivo call", () => {
  test("a number that is no line here, or a Twilio line, is rejected without being answered", async () => {
    const t = fresh({ billing: false });
    await withLine(t, demoLine);
    expect(await t.answer({ ...plivoLine, number: "+302109999999" }, 3)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup reason="rejected"/></Response>',
    );
    // demoLine is a Twilio line: Plivo cannot ring it.
    expect(await t.answer(demoLine, 4)).toContain(
      '<Hangup reason="rejected"/>',
    );
  });

  test("Twilio's webhook cannot ring a Plivo line", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const params = {
      AccountSid: accountSid,
      CallSid: callId(5),
      From: caller,
      To: plivoLine.number,
    };
    const response = await t.post(
      "/twilio/voice",
      params,
      await hmacSha1(authToken, `${base}/twilio/voice`, params),
    );
    expect(await response.text()).toContain('language="el-GR"');
    expect(await response.text().catch(() => "")).not.toContain("<Stream");
  });

  test("with no install connected, the call goes to the line's fallback", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const xml = await t.answer(plivoLine, 6);
    expect(xml).toContain("<Dial><Number>+306922222222</Number></Dial>");
    expect(xml).not.toContain("<Stream");
  });

  test("is carried both ways as the install gets a Twilio call; the key works once; a hand-over goes to the line's fallback", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const desk = await t.connectedDesk();
    const xml = await t.answer(plivoLine, 7);
    expect(xml).toContain(
      '<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000"',
    );
    expect(xml).toContain(
      ">wss://blackark-phone.example.workers.dev/plivo/media/plivo-shop</Stream>",
    );
    // Plivo allows only letters and digits in the extra headers.
    expect(/extraHeaders="([^"]*)"/.exec(xml)?.[1]).toMatch(
      /^key=[A-Za-z0-9]+;from=[0-9]*$/,
    );
    // Unbilled: when the stream ends, the caller goes to the fallback, as on Twilio.
    expect(xml).toContain(
      "</Stream><Dial><Number>+306922222222</Number></Dial>",
    );

    // A stream with a made-up key is closed.
    const stranger = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(
      stranger,
      xml.replace(/key=[A-Za-z0-9]+/, "key=madeup"),
      plivoUuid(7),
    );
    await until(() => stranger.readyState === 3);

    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(7));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    const id = await idOf(7);
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: id,
      from: caller,
      to: plivoLine.number,
    });

    // Single use.
    const again = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(again, xml, plivoUuid(7));
    await until(() => again.readyState === 3);

    // Caller → install: the same media message a Twilio call gives.
    plivo.send(
      JSON.stringify({
        event: "media",
        sequenceNumber: 2,
        streamId: "11111111-2222-4333-8444-555555555555",
        media: { track: "inbound", timestamp: "1", chunk: 1, payload: "AAAA" },
        extra_headers: "",
      }),
    );
    await until(() => desk.messages().some((m) => m.type === "media"));
    expect(desk.messages().find((m) => m.type === "media")).toEqual({
      type: "media",
      callId: id,
      payload: "AAAA",
    });
    plivo.send(
      JSON.stringify({
        event: "dtmf",
        streamId: "s",
        dtmf: { track: "inbound", digit: "5", timestamp: "1" },
      }),
    );
    await until(() => desk.messages().some((m) => m.type === "dtmf"));
    expect(desk.messages().find((m) => m.type === "dtmf")).toEqual({
      type: "dtmf",
      callId: id,
      digit: "5",
    });

    // Install → caller: μ-law 8 kHz, as Plivo's playAudio; clear and mark as Plivo has them.
    desk.send(JSON.stringify({ type: "media", callId: id, payload: "BBBB" }));
    desk.send(JSON.stringify({ type: "clear", callId: id }));
    desk.send(JSON.stringify({ type: "mark", callId: id, name: "said" }));
    await until(() => plivo.messages().length >= 3);
    expect(plivo.messages().slice(0, 3)).toEqual([
      {
        event: "playAudio",
        media: {
          contentType: "audio/x-mulaw",
          sampleRate: 8000,
          payload: "BBBB",
        },
      },
      {
        event: "clearAudio",
        streamId: "11111111-2222-4333-8444-555555555555",
      },
      {
        event: "checkpoint",
        streamId: "11111111-2222-4333-8444-555555555555",
        name: "said",
      },
    ]);
    plivo.send(
      JSON.stringify({ event: "playedStream", streamId: "s", name: "said" }),
    );
    await until(() => desk.messages().some((m) => m.type === "mark"));
    expect(desk.messages().find((m) => m.type === "mark")).toEqual({
      type: "mark",
      callId: id,
      name: "said",
    });

    // The hand-over: Plivo is told to fetch the next XML; the number is the line's.
    desk.send(
      JSON.stringify({ type: "transfer", callId: id, to: "+15550000000" }),
    );
    await until(() => t.plivo.length > 0);
    expect(t.plivo[0]).toMatchObject({
      url: `https://api.plivo.com/v1/Account/${plivoAuthId}/Call/${plivoUuid(7)}/`,
      method: "POST",
    });
    expect(plivoBody(t.plivo[0])).toEqual({
      legs: "aleg",
      aleg_url: `${base}/plivo/next/forward/plivo-shop`,
      aleg_method: "POST",
    });
    const next = await t.plivoPost("/plivo/next/forward/plivo-shop", {
      CallUUID: plivoUuid(7),
      From: "306912345678",
      To: "302102222222",
      Direction: "inbound",
    });
    const nextXml = await next.text();
    expect(nextXml).toContain("<Dial><Number>+306922222222</Number></Dial>");
    expect(nextXml).not.toContain("15550000000");

    // Plivo closes the stream: the install hears call.end once.
    plivo.send(JSON.stringify({ event: "stop" }));
    await until(() => desk.messages().some((m) => m.type === "call.end"));
    plivo.close();
    await Bun.sleep(10);
    expect(desk.messages().filter((m) => m.type === "call.end").length).toBe(1);
  });

  test("Plivo's next-XML request for a call that is not this line's gets a hang-up", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const xml = await (
      await t.plivoPost("/plivo/next/forward/plivo-shop", {
        CallUUID: plivoUuid(99),
        From: "306912345678",
        To: "302102222222",
        Direction: "inbound",
      })
    ).text();
    expect(xml).toContain("<Hangup/>");
    expect(xml).not.toContain("<Dial");
  });

  test("when the install drops mid-call, the caller goes to the fallback; the install's hang-up hangs up", async () => {
    const t = fresh({ billing: false });
    await withLine(t);
    const desk = await t.connectedDesk();
    const xml = await t.answer(plivoLine, 8);
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(8));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "hangup", callId: await idOf(8) }));
    await until(() => t.plivo.length > 0);
    expect(t.plivo[0]).toMatchObject({
      url: `https://api.plivo.com/v1/Account/${plivoAuthId}/Call/${plivoUuid(8)}/`,
      method: "DELETE",
    });
    desk.close(1006, "gone");
    await until(() => t.plivo.length > 1);
    expect(plivoBody(t.plivo[1])).toMatchObject({
      aleg_url: `${base}/plivo/next/forward/plivo-shop`,
    });
  });
});

const billedPlivo: Line = {
  ...plivoLine,
  name: "plivo-billed",
  number: "+302103333333",
  fallback: "+306933333333",
};

async function billed(options: Parameters<typeof plivoSetup>[0] = {}) {
  const t = fresh({ timing: { minuteMs: 300, marginMs: 100 }, ...options });
  await withLine(t, billedPlivo);
  await t.admin("bill", { name: billedPlivo.name, customerId: "demo-phone" });
  return t;
}
async function deskWithBalance(t: ReturnType<typeof plivoSetup>) {
  const desk = await t.connectedDesk();
  await until(() => desk.messages().some((m) => m.type === "phone.balance"));
  return desk;
}

describe("the prepaid balance on a Plivo line", () => {
  test("a balance that cannot pay a first minute: busy, not answered (Plivo does not bill it)", async () => {
    const t = await billed({ balance: 128 });
    await deskWithBalance(t);
    expect(await t.answer(billedPlivo, 20)).toContain(
      '<Hangup reason="busy"/>',
    );
    // With no install, the first minute includes the forwarded leg (129 + 193 mobile).
    const offline = await billed({ balance: 321 });
    expect(await offline.answer(billedPlivo, 21)).toContain(
      '<Hangup reason="busy"/>',
    );
    offline.bank.balance = 322;
    expect(await offline.answer(billedPlivo, 22)).toContain(
      `<Dial callbackUrl="${base}/plivo/dialed/plivo-billed" callbackMethod="POST"><Number>+306933333333</Number></Dial>`,
    );
  });

  test("a billed call is answered with the stream only, then charged at the end from Plivo's hang-up; a repeated hang-up is not charged twice", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const xml = await t.answer(billedPlivo, 23);
    expect(xml).toContain("</Stream><Hangup/>");
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(23));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.asked.length = 0;
    const hung = await t.hangup(billedPlivo, 23, "completed", 75);
    // Plivo retries anything but 200.
    expect(hung.status).toBe(200);
    const id = await idOf(23);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(JSON.stringify(t.asked)).not.toContain("3069");
    expect(t.bank.balance).toBe(10_000 - 2 * 129);
    expect(desk.messages()).toContainEqual({
      type: "call.status",
      callId: id,
      status: "completed",
      duration: 75,
    });
    expect((await t.hangup(billedPlivo, 23, "completed", 75)).status).toBe(200);
    expect(t.asked.length).toBe(1);
    expect(t.bank.balance).toBe(10_000 - 2 * 129);
  });

  test("a call put through is charged per part: the forwarded leg from Plivo's Dial callback, then the incoming seconds", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const xml = await t.answer(billedPlivo, 24);
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(24));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    const id = await idOf(24);
    desk.send(JSON.stringify({ type: "transfer", callId: id }));
    await until(() => t.plivo.length > 0);
    const next = await (
      await t.plivoPost("/plivo/next/forward/plivo-billed", {
        CallUUID: plivoUuid(24),
        From: "306912345678",
        To: "302103333333",
        Direction: "inbound",
      })
    ).text();
    expect(next).toContain(
      `<Dial callbackUrl="${base}/plivo/dialed/plivo-billed" callbackMethod="POST"><Number>+306933333333</Number></Dial>`,
    );
    t.asked.length = 0;
    const dialEvent = {
      DialAction: "hangup",
      DialALegUUID: plivoUuid(24),
      DialBLegUUID: plivoUuid(124),
      DialBLegDuration: "61",
      DialBLegBillDuration: "61",
      DialBLegStatus: "completed",
    };
    expect(
      (await t.plivoPost("/plivo/dialed/plivo-billed", dialEvent)).status,
    ).toBe(200);
    // Plivo may send the same callback again: charged once.
    await t.plivoPost("/plivo/dialed/plivo-billed", dialEvent);
    // The answer event of the B leg charges nothing.
    await t.plivoPost("/plivo/dialed/plivo-billed", {
      ...dialEvent,
      DialAction: "answer",
    });
    await t.hangup(billedPlivo, 24, "completed", 75);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "mobile", seconds: 61 }],
      },
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 193 - 2 * 129);
  });

  test("an unanswered call is not charged", async () => {
    const t = await billed({ balance: 10_000 });
    await t.answer(billedPlivo, 25);
    t.asked.length = 0;
    await t.hangup(billedPlivo, 25, "completed", 0);
    expect(t.asked).toEqual([]);
  });

  test("when the next minute cannot be paid the call ends before it starts; with under 2 s of the paid minute left, without the recording", async () => {
    // 300 pays two minutes at 129 (258), not a third.
    const t = await billed({
      balance: 300,
      plivoAudio: "https://blackark.example/phone-audio",
    });
    const desk = await deskWithBalance(t);
    const xml = await t.answer(billedPlivo, 26);
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(26));
    await Bun.sleep(250);
    expect(t.plivo).toEqual([]);
    await until(() => t.plivo.length > 0);
    expect(plivoBody(t.plivo[0])).toMatchObject({
      aleg_url: `${base}/plivo/next/time-up/plivo-billed`,
    });
    expect(
      desk
        .messages()
        .some(
          (m) =>
            m.type === "call.ending" &&
            m.callId ===
              desk.messages().find((x) => x.type === "call.start")?.callId,
        ),
    ).toBe(true);
    const next = await (
      await t.plivoPost("/plivo/next/time-up/plivo-billed", {
        CallUUID: plivoUuid(26),
        From: "306912345678",
        To: "302103333333",
        Direction: "inbound",
      })
    ).text();
    // A 300 ms minute leaves no whole second for the sentence: the call just ends (Security
    // Engineer, P1: the time-up never depends on the recording's length).
    expect(next).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
    );
    await Bun.sleep(400);
    expect(t.plivo.length).toBe(1);
  });

  test("blackark.uk down: ONE call on the last balance known, then busy", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    t.bank.reachable = false;
    expect(await t.answer(billedPlivo, 30)).toContain("<Stream");
    expect(await t.answer(billedPlivo, 31)).toContain(
      '<Hangup reason="busy"/>',
    );
  });
});

const created = (t: ReturnType<typeof plivoSetup>) =>
  t.plivo.filter((entry) => entry.url.endsWith("/Call/"));
async function dialResult(desk: FakeSocket, requestId: string) {
  await until(() =>
    desk
      .messages()
      .some((m) => m.type === "dial.result" && m.requestId === requestId),
  );
  return desk
    .messages()
    .find((m) => m.type === "dial.result" && m.requestId === requestId);
}
const dial = (desk: FakeSocket, requestId: string, to: string) =>
  desk.send(JSON.stringify({ type: "dial", requestId, to }));

describe("outgoing calls on a Plivo line (v0.1.72)", () => {
  test("placed through Plivo's Call API from the line's number, streamed to the install, charged at the landline rate", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    t.asked.length = 0;
    dial(desk, "request-0001", "+302107654321");
    const result = await dialResult(desk, "request-0001");
    const id = await plivoCallId(plivoUuid(900));
    expect(result).toMatchObject({ ok: true, callId: id });
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    const [request] = created(t);
    expect(request).toMatchObject({
      url: `https://api.plivo.com/v1/Account/${plivoAuthId}/Call/`,
      method: "POST",
    });
    expect(plivoBody(request)).toEqual({
      from: "302103333333",
      to: "302107654321",
      answer_url: `${base}/plivo/answer`,
      answer_method: "POST",
      hangup_url: `${base}/plivo/hangup`,
      hangup_method: "POST",
      ring_timeout: 30,
      time_limit: 900,
    });
    // The callee answers: Plivo asks for the XML, and gets the stream.
    const xml = await (
      await t.plivoPost("/plivo/answer", {
        CallUUID: plivoUuid(901),
        RequestUUID: plivoUuid(900),
        From: "302103333333",
        To: "302107654321",
        Direction: "outbound",
        CallStatus: "in-progress",
        Event: "StartApp",
      })
    ).text();
    expect(xml).toContain('<Stream bidirectional="true"');
    expect(xml).toContain("</Stream><Hangup/>");
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(901));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: id,
      direction: "outgoing",
      requestId: "request-0001",
      from: billedPlivo.number,
    });
    // Hanging up now uses the call's own id at Plivo.
    desk.send(JSON.stringify({ type: "hangup", callId: id }));
    await until(() => t.plivo.length > 1);
    expect(t.plivo.at(-1)).toMatchObject({
      url: `https://api.plivo.com/v1/Account/${plivoAuthId}/Call/${plivoUuid(901)}/`,
      method: "DELETE",
    });
    t.asked.length = 0;
    expect(
      (
        await t.plivoPost("/plivo/hangup", {
          CallUUID: plivoUuid(901),
          RequestUUID: plivoUuid(900),
          From: "302103333333",
          To: "302107654321",
          Direction: "outbound",
          CallStatus: "completed",
          Duration: "61",
          Event: "Hangup",
        })
      ).status,
    ).toBe(200);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "landline", seconds: 61 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 140);
  });

  test("an outgoing call's hang-up without its request id is still found by its call id, freeing its place", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0010", "+302107654321");
    await dialResult(desk, "request-0010");
    await t.plivoPost("/plivo/answer", {
      CallUUID: plivoUuid(901),
      RequestUUID: plivoUuid(900),
      From: "302103333333",
      To: "302107654321",
      Direction: "outbound",
    });
    t.asked.length = 0;
    await t.plivoPost("/plivo/hangup", {
      CallUUID: plivoUuid(901),
      From: "302103333333",
      To: "302107654321",
      Direction: "outbound",
      CallStatus: "completed",
      Duration: "20",
    });
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: await plivoCallId(plivoUuid(900)),
        parts: [{ kind: "landline", seconds: 20 }],
      },
    ]);
  });

  test("an outgoing call not answered is not charged, and the install hears it as no-answer", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0002", "+306912345678");
    expect(await dialResult(desk, "request-0002")).toMatchObject({ ok: true });
    t.asked.length = 0;
    await t.plivoPost("/plivo/hangup", {
      CallUUID: plivoUuid(950),
      RequestUUID: plivoUuid(900),
      From: "302103333333",
      To: "306912345678",
      Direction: "outbound",
      CallStatus: "timeout",
      Duration: "0",
      Event: "Hangup",
    });
    expect(t.asked).toEqual([]);
    expect(desk.messages()).toContainEqual({
      type: "call.status",
      callId: await plivoCallId(plivoUuid(900)),
      status: "no-answer",
      duration: 0,
    });
  });

  test("Plivo's answer for a request this line did not make is hung up", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    const xml = await (
      await t.plivoPost("/plivo/answer", {
        CallUUID: plivoUuid(901),
        RequestUUID: plivoUuid(777),
        From: "302103333333",
        To: "302107654321",
        Direction: "outbound",
      })
    ).text();
    expect(xml).toContain("<Hangup/>");
    expect(xml).not.toContain("<Stream");
  });

  test("the same checks as Twilio's: the number, the balance, a billed line, Plivo set up, one call per request", async () => {
    const t = await billed({ balance: 139 });
    const desk = await deskWithBalance(t);
    dial(desk, "refused-0001", "+30901234567");
    expect(await dialResult(desk, "refused-0001")).toMatchObject({
      ok: false,
      reason: "number",
    });
    dial(desk, "refused-0002", "+302107654321");
    expect(await dialResult(desk, "refused-0002")).toMatchObject({
      ok: false,
      reason: "balance",
    });
    t.bank.balance = 10_000;
    dial(desk, "request-0003", "+302107654321");
    expect(await dialResult(desk, "request-0003")).toMatchObject({ ok: true });
    dial(desk, "request-0003", "+302107654321");
    await until(
      () =>
        desk
          .messages()
          .filter(
            (m) => m.type === "dial.result" && m.requestId === "request-0003",
          ).length === 2,
    );
    expect(
      desk
        .messages()
        .filter(
          (m) => m.type === "dial.result" && m.requestId === "request-0003",
        )[1],
    ).toMatchObject({ ok: false, reason: "failed" });
    expect(created(t)).toHaveLength(1);

    const unbilled = fresh({ billing: false });
    await withLine(unbilled);
    const other = await unbilled.connectedDesk();
    dial(other, "request-0004", "+302107654321");
    expect(await dialResult(other, "request-0004")).toMatchObject({
      ok: false,
      reason: "not-billed",
    });

    const unset = await billed({ balance: 10_000, plivo: false });
    const third = await deskWithBalance(unset);
    dial(third, "request-0005", "+302107654321");
    expect(await dialResult(third, "request-0005")).toMatchObject({
      ok: false,
      reason: "unavailable",
    });
    expect(created(unset)).toEqual([]);
  });

  test("when the next minute cannot be paid, an answered outgoing call is moved to its ending", async () => {
    // 300 pays two landline minutes (280), not a third.
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0007", "+302107654321");
    await dialResult(desk, "request-0007");
    await t.plivoPost("/plivo/answer", {
      CallUUID: plivoUuid(901),
      RequestUUID: plivoUuid(900),
      From: "302103333333",
      To: "302107654321",
      Direction: "outbound",
    });
    await until(() => t.plivo.length > 1, 2000);
    expect(t.plivo.at(-1)).toMatchObject({
      url: `https://api.plivo.com/v1/Account/${plivoAuthId}/Call/${plivoUuid(901)}/`,
      method: "POST",
    });
    expect(plivoBody(t.plivo.at(-1))).toMatchObject({
      aleg_url: `${base}/plivo/next/out-time-up/plivo-billed`,
    });
    // With no recording set, the call just ends.
    const next = await (
      await t.plivoPost("/plivo/next/out-time-up/plivo-billed", {
        CallUUID: plivoUuid(901),
        From: "302103333333",
        To: "302107654321",
        Direction: "outbound",
      })
    ).text();
    expect(next).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
    );
  });

  test("an install's hang-up for an outgoing call not yet answered does nothing, as on Twilio", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0008", "+302107654321");
    const result = await dialResult(desk, "request-0008");
    desk.send(
      JSON.stringify({ type: "hangup", callId: String(result?.callId) }),
    );
    // Not yet answered, so no stream: an install acts only on calls it is carrying.
    await Bun.sleep(50);
    expect(t.plivo.filter((entry) => entry.method === "DELETE")).toEqual([]);
  });
});

describe("the CLI and the directory", () => {
  function cli(t: ReturnType<typeof plivoSetup>) {
    return async (...args: string[]) => {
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
  }

  test("add-line --provider plivo, and provider-line, set a line's provider; lines shows it", async () => {
    const t = fresh({ billing: false });
    const run = cli(t);
    expect(
      (
        await run(
          "add-line",
          "plivo-shop",
          "+302102222222",
          "+306922222222",
          "--provider",
          "plivo",
        )
      ).code,
    ).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("on Plivo");
    expect(await t.answer(plivoLine, 40)).toContain("<Dial>");
    expect((await run("provider-line", "plivo-shop", "twilio")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).not.toContain("on Plivo");
    expect(await t.answer(plivoLine, 41)).toContain(
      '<Hangup reason="rejected"/>',
    );
    expect((await run("provider-line", "plivo-shop", "plivo")).code).toBe(0);
    expect(await t.answer(plivoLine, 42)).toContain("<Dial>");
    const wrong = await run("provider-line", "plivo-shop", "carrier-pigeon");
    expect(wrong.code).toBe(1);
    expect(
      (await run("add-line", "x-shop", "+302104444444", "--provider", "pigeon"))
        .code,
    ).toBe(1);
  });

  test("a directory made before providers gains the column, and its lines stay Twilio's", async () => {
    const t = fresh({ billing: false });
    const old = t.env.DIRECTORY.state("directory").storage.sql;
    old.exec(
      "CREATE TABLE lines (name TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, token_sha256 TEXT NOT NULL UNIQUE, fallback TEXT, customer TEXT)",
    );
    old.exec(
      "INSERT INTO lines VALUES (?, ?, ?, NULL, NULL)",
      demoLine.name,
      demoLine.number,
      demoLine.tokenSha256,
    );
    const { lines } = (await (await t.admin("lines", {})).json()) as {
      lines: Line[];
    };
    expect(lines).toEqual([
      {
        name: demoLine.name,
        number: demoLine.number,
        tokenSha256: demoLine.tokenSha256,
      },
    ]);
    expect(
      (await t.admin("provider", { name: demoLine.name, provider: "plivo" }))
        .status,
    ).toBe(200);
    await t.connectedDesk();
    expect(await t.answer(demoLine, 43)).toContain("<Stream");
  });

  test("a line without a provider stays Twilio's", async () => {
    const t = fresh({ billing: false });
    await withLine(t, demoLine);
    const { lines } = (await (await t.admin("lines", {})).json()) as {
      lines: Line[];
    };
    expect(lines[0]?.provider).toBeUndefined();
  });
});

describe("the Security Engineer's Plivo findings (16 Dec 2026)", () => {
  const inbound = (n: number) => ({
    CallUUID: plivoUuid(n),
    From: "306912345678",
    To: "302103333333",
    Direction: "inbound",
  });
  const bareHangup =
    '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

  async function onCall(t: ReturnType<typeof plivoSetup>, n: number) {
    const desk = await deskWithBalance(t);
    const xml = await t.answer(billedPlivo, n);
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(n));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    return { desk, xml };
  }

  test("P1: the time-up's hang-up is scheduled inside the paid minute, however long the recording", async () => {
    // A 4 s minute whose next is due 3.5 s before it ends; 200 pays one minute (129), not two.
    const t = await billed({
      balance: 200,
      timing: { minuteMs: 4000, marginMs: 3500 },
      plivoAudio: "https://blackark.example/phone-audio",
    });
    await deskWithBalance(t);
    const before = Date.now();
    const xml = await t.answer(billedPlivo, 40);
    const plivo = (await t.plivoMedia(xml)) as FakeSocket;
    t.plivoStart(plivo, xml, plivoUuid(40));
    await until(() => t.plivo.length > 0, 3000);
    expect(plivoBody(t.plivo[0])).toMatchObject({
      aleg_url: `${base}/plivo/next/time-up/plivo-billed`,
    });
    const next = await (
      await t.plivoPost("/plivo/next/time-up/plivo-billed", inbound(40))
    ).text();
    const fetched = Date.now();
    // Plivo's <Hangup schedule="N"/> ends the call N seconds on while <Play> runs.
    const scheduled =
      /^<\?xml version="1.0" encoding="UTF-8"\?><Response><Hangup schedule="(\d+)"\/><Play>https:\/\/blackark\.example\/phone-audio\/time-up\.mp3<\/Play><Hangup\/><\/Response>$/.exec(
        next,
      );
    expect(scheduled).not.toBeNull();
    const seconds = Number(scheduled?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(1);
    // The call was answered after `before`: its paid minute ends no sooner than before + 4 s.
    expect(fetched + seconds * 1000).toBeLessThanOrEqual(before + 4000);
  });

  test("P1: once a call's time is up, a late hand-over fetches a hang-up, not the fallback", async () => {
    // 200 pays one 300 ms minute, not two.
    const t = await billed({ balance: 200 });
    await onCall(t, 41);
    await until(() => t.plivo.length > 0);
    expect(plivoBody(t.plivo[0])).toMatchObject({
      aleg_url: `${base}/plivo/next/time-up/plivo-billed`,
    });
    const next = await (
      await t.plivoPost("/plivo/next/forward/plivo-billed", inbound(41))
    ).text();
    expect(next).toBe(bareHangup);
  });

  test("P2: each nonce Plivo signs is taken once: a replayed webhook or stream upgrade is refused", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    const params = {
      ...inbound(42),
      CallStatus: "ringing",
      Event: "StartApp",
    };
    const xml = await (
      await t.plivoPost("/plivo/answer", params, undefined, "replayed-1")
    ).text();
    expect(xml).toContain("<Stream");
    t.asked.length = 0;
    const replayed = await t.plivoPost(
      "/plivo/answer",
      params,
      undefined,
      "replayed-1",
    );
    expect(replayed.status).toBe(403);
    expect(t.asked).toEqual([]);
    expect(await t.plivoMedia(xml, true, "replayed-2")).toBeInstanceOf(
      FakeSocket,
    );
    const again = await t.plivoMedia(xml, true, "replayed-2");
    expect(again).toBeInstanceOf(Response);
    expect((again as Response).status).toBe(403);
    // A nonce first seen on a webhook is not taken for a stream either.
    const crossed = await t.plivoMedia(xml, true, "replayed-1");
    expect((crossed as Response).status).toBe(403);
  });

  test("P2: a second answer for a call that has a meter is hung up, neither resetting nor re-admitting it", async () => {
    const t = await billed({ balance: 10_000 });
    await onCall(t, 43);
    t.asked.length = 0;
    expect(await t.answer(billedPlivo, 43)).toBe(bareHangup);
    expect(t.asked).toEqual([]);
    await t.hangup(billedPlivo, 43, "completed", 75);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: await idOf(43),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
  });

  test("P2: Plivo asking again before the audio connects gets the stream again, with a new key, and the call is not admitted twice", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const first = await t.answer(billedPlivo, 45);
    expect(first).toContain("<Stream");
    t.asked.length = 0;
    const again = await t.answer(billedPlivo, 45);
    expect(again).toContain("<Stream");
    expect(again).not.toBe(first);
    // Not admitted again: no new balance question or hold.
    expect(t.asked).toEqual([]);
    // The first answer's key no longer opens the audio; the second's does.
    const stale = (await t.plivoMedia(first)) as FakeSocket;
    t.plivoStart(stale, first, plivoUuid(45));
    await until(() => stale.readyState === 3);
    const plivo = (await t.plivoMedia(again)) as FakeSocket;
    t.plivoStart(plivo, again, plivoUuid(45));
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    await t.hangup(billedPlivo, 45, "completed", 30);
    expect(t.asked.filter((a) => a.action === "charge")).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: await idOf(45),
        parts: [{ kind: "incoming", seconds: 30 }],
      },
    ]);
  });

  test("P2: asking again 30 s or more after the first answer gets a hang-up, not a new stream (re-check, L-e)", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    const realNow = Date.now;
    expect(await t.answer(billedPlivo, 46)).toContain("<Stream");
    try {
      Date.now = () => realNow() + 31_000;
      expect(await t.answer(billedPlivo, 46)).toBe(bareHangup);
    } finally {
      Date.now = realNow;
    }
  });

  test("P2: /plivo/media/<line> is refused for a line that is not Plivo's", async () => {
    const t = fresh();
    expect((await t.admin("add", { line: demoLine })).status).toBe(200);
    // The Twilio line's object has had a call, so it knows its line.
    await t.voice(demoLine, 1);
    const host = new URL(base).host;
    const refused = await t.plivoUpgrade(
      `wss://${host}/plivo/media/${demoLine.name}`,
    );
    expect(refused).toBeInstanceOf(Response);
    expect((refused as Response).status).toBe(404);
    // Nor for a line the relay has never seen a call on.
    const unknown = await t.plivoUpgrade(`wss://${host}/plivo/media/no-line`);
    expect((unknown as Response).status).toBe(404);
  });

  test("P3: a hang-up whose handling throws before the charge lets Plivo's retry charge it, once", async () => {
    const t = await billed({ balance: 10_000 });
    const { desk } = await onCall(t, 44);
    t.asked.length = 0;
    // The install's socket fails once, as the relay tells it the call ended: before the charge.
    const server = desk.peer;
    const send = server.send.bind(server);
    let failures = 1;
    server.send = (data) => {
      if (failures-- > 0) throw new Error("socket gone");
      send(data);
    };
    const params = {
      ...inbound(44),
      CallStatus: "completed",
      Duration: "75",
      BillDuration: "75",
      Event: "Hangup",
    };
    const first = await t
      .plivoPost("/plivo/hangup", params, undefined, "retried-1")
      .then(
        (response) => response.status,
        () => 500,
      );
    expect(first).toBe(500);
    expect(t.asked).toEqual([]);
    // Plivo retries anything but 200, with the same nonce or a new one: charged once.
    expect(
      (await t.plivoPost("/plivo/hangup", params, undefined, "retried-1"))
        .status,
    ).toBe(200);
    expect((await t.plivoPost("/plivo/hangup", params)).status).toBe(200);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: await idOf(44),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
  });

  test("P3: a forwarded leg's report is taken once per B leg (DialBLegUUID)", async () => {
    const t = await billed({ balance: 10_000 });
    const { desk } = await onCall(t, 45);
    desk.send(JSON.stringify({ type: "transfer", callId: await idOf(45) }));
    await until(() => t.plivo.length > 0);
    t.asked.length = 0;
    const leg = (b: number, seconds: number) => ({
      DialAction: "hangup",
      DialALegUUID: plivoUuid(45),
      DialBLegUUID: plivoUuid(b),
      DialBLegDuration: String(seconds),
      DialBLegBillDuration: String(seconds),
      DialBLegStatus: "completed",
    });
    await t.plivoPost("/plivo/dialed/plivo-billed", leg(145, 61));
    await t.plivoPost("/plivo/dialed/plivo-billed", leg(145, 61));
    await t.plivoPost("/plivo/dialed/plivo-billed", leg(146, 30));
    const id = await idOf(45);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "mobile", seconds: 61 }],
      },
      {
        action: "charge",
        customerId: "demo-phone",
        callId: id,
        parts: [{ kind: "mobile", seconds: 30 }],
      },
    ]);
  });

  test("P4: an outgoing call is known by RequestUUID or ALegRequestUUID, whichever Plivo sends", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const outbound = {
      From: "302103333333",
      To: "302107654321",
      Direction: "outbound",
    };
    dial(desk, "request-0020", "+302107654321");
    const answered = await plivoCallId(plivoUuid(900));
    expect(await dialResult(desk, "request-0020")).toMatchObject({
      ok: true,
      callId: answered,
    });
    const xml = await (
      await t.plivoPost("/plivo/answer", {
        ...outbound,
        CallUUID: plivoUuid(951),
        ALegRequestUUID: plivoUuid(900),
        CallStatus: "in-progress",
        Event: "StartApp",
      })
    ).text();
    expect(xml).toContain("<Stream");
    t.asked.length = 0;
    await t.plivoPost("/plivo/hangup", {
      ...outbound,
      CallUUID: plivoUuid(951),
      ALegRequestUUID: plivoUuid(900),
      CallStatus: "completed",
      Duration: "20",
      Event: "Hangup",
    });
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: answered,
        parts: [{ kind: "landline", seconds: 20 }],
      },
    ]);
    // Not answered: its hang-up names it only by ALegRequestUUID.
    dial(desk, "request-0021", "+302107654321");
    const unanswered = await plivoCallId(plivoUuid(901));
    expect(await dialResult(desk, "request-0021")).toMatchObject({
      ok: true,
      callId: unanswered,
    });
    await t.plivoPost("/plivo/hangup", {
      ...outbound,
      CallUUID: plivoUuid(952),
      ALegRequestUUID: plivoUuid(901),
      CallStatus: "timeout",
      Duration: "0",
      Event: "Hangup",
    });
    expect(desk.messages()).toContainEqual({
      type: "call.status",
      callId: unanswered,
      status: "no-answer",
      duration: 0,
    });
  });

  test("P4: an outgoing call whose answer is refused gives back its live slot and its first minute", async () => {
    // 280 pays two landline first minutes (140 each); minutes long enough that no alarm runs.
    const t = await billed({
      balance: 280,
      timing: { minuteMs: 60_000, marginMs: 12_000 },
    });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0030", "+302107654321");
    expect(await dialResult(desk, "request-0030")).toMatchObject({ ok: true });
    dial(desk, "request-0031", "+302107654321");
    expect(await dialResult(desk, "request-0031")).toMatchObject({ ok: true });
    dial(desk, "request-0032", "+302107654321");
    expect(await dialResult(desk, "request-0032")).toMatchObject({
      ok: false,
      reason: "limit-live",
    });
    // Plivo answers the first with a call id the relay cannot use: refused.
    const xml = await (
      await t.plivoPost("/plivo/answer", {
        CallUUID: "not-a-uuid",
        RequestUUID: plivoUuid(900),
        From: "302103333333",
        To: "302107654321",
        Direction: "outbound",
      })
    ).text();
    expect(xml).toBe(bareHangup);
    dial(desk, "request-0033", "+302107654321");
    expect(await dialResult(desk, "request-0033")).toMatchObject({ ok: true });
  });

  test("P5: Plivo's API is called with redirect: manual, and a redirect counts as a failure", async () => {
    const seen: { url: string; redirect: RequestInit["redirect"] }[] = [];
    const t = await billed({
      balance: 10_000,
      api: (url, init) => {
        if (!url.startsWith("https://api.plivo.com/")) return null;
        seen.push({ url, redirect: init.redirect });
        return Response.json(
          { request_uuid: plivoUuid(900) },
          { status: 302, headers: { location: "https://elsewhere.example/" } },
        );
      },
    });
    const { desk } = await onCall(t, 47);
    dial(desk, "request-0040", "+302107654321");
    expect(await dialResult(desk, "request-0040")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    const id = await idOf(47);
    desk.send(JSON.stringify({ type: "transfer", callId: id }));
    await until(() => t.logs.some((line) => line.includes("hand-over failed")));
    desk.send(JSON.stringify({ type: "hangup", callId: id }));
    await until(() => seen.length === 3);
    expect(seen.map((entry) => entry.redirect)).toEqual([
      "manual",
      "manual",
      "manual",
    ]);
  });
});
