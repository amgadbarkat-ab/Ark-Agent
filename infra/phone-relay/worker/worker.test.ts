/**
 * The Workers phone relay under `bun test`, against stand-ins for the runtime (`stand-ins.ts`), for
 * blackark.uk and for Twilio (`harness.ts`). Nothing leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { Line } from "../core";
import {
  accountSid,
  authToken,
  base,
  caller,
  callId,
  decoded,
  demoLine,
  hmacSha1,
  mailServer,
  setup,
  until,
} from "./harness";
import type { FakeSocket } from "./stand-ins";

const made: ReturnType<typeof setup>[] = [];
afterEach(() => {
  for (const t of made.splice(0)) {
    t.stop();
    // No caller's number in any log line, in any test.
    expect(t.logs.filter((line) => line.includes("+3069"))).toEqual([]);
  }
});
function fresh(options: Parameters<typeof setup>[0] = {}) {
  const t = setup(options);
  made.push(t);
  return t;
}

describe("Twilio's webhooks on the Workers relay", () => {
  test("a signed webhook is taken; an unsigned one, or one for another account, is refused", async () => {
    const t = fresh({ billing: false });
    expect((await t.admin("add", { line: demoLine })).status).toBe(200);
    const params = {
      AccountSid: accountSid,
      CallSid: callId(1),
      From: caller,
      To: demoLine.number,
    };
    expect((await t.post("/twilio/voice", params)).status).toBe(200);
    expect((await t.post("/twilio/voice", params, "bad")).status).toBe(403);
    const other = { ...params, AccountSid: `AC${"2".repeat(32)}` };
    expect(
      (
        await t.post(
          "/twilio/voice",
          other,
          await hmacSha1(authToken, `${base}/twilio/voice`, other),
        )
      ).status,
    ).toBe(403);
  });

  test("with no install connected, a call goes to the fallback number", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const twiml = await t.voice(demoLine, 2);
    expect(twiml).toContain("<Dial>+306900000000</Dial>");
    expect(twiml).not.toContain("<Stream");
  });

  test("a SIP call reaches a line only through the SIP address bound to it (Security Engineer, PR 250)", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const sipCall = (to: string, n: number) =>
      t
        .post("/twilio/voice", {
          AccountSid: accountSid,
          CallSid: callId(n),
          From: "sip:+306912345678@zadarma.example",
          To: to,
        })
        .then((response) => response.text());
    // Unbound, the line refuses SIP calls, even one naming its number.
    expect(
      await sipCall(`sip:${demoLine.number}@blackark.sip.twilio.com`, 4),
    ).toContain('language="el-GR"');
    const user = "l0123456789abcdef01234567";
    expect(
      (
        await t.admin("sip", {
          name: demoLine.name,
          sip: `${user}@blackark.sip.twilio.com`,
        })
      ).status,
    ).toBe(200);
    // Its number in a SIP address still reaches nothing; its own address reaches it.
    expect(
      await sipCall(`sip:${demoLine.number}@blackark.sip.twilio.com`, 5),
    ).toContain('language="el-GR"');
    const desk = await t.connectedDesk();
    expect(
      await sipCall(`sip:${user}@blackark.sip.twilio.com;transport=tls`, 6),
    ).toContain("<Connect><Stream");
    expect(desk.messages().length).toBeGreaterThan(0);
  });

  test("a SIP call passed to a person shows the line's own number, which Twilio accepts as caller ID (#109, 16 Dec)", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const user = "l0123456789abcdef01234567";
    await t.admin("sip", {
      name: demoLine.name,
      sip: `${user}@blackark.sip.twilio.com`,
    });
    const twiml = await t
      .post("/twilio/voice", {
        AccountSid: accountSid,
        CallSid: callId(7),
        From: "sip:+306912345678@zadarma.example",
        To: `sip:${user}@blackark.sip.twilio.com`,
      })
      .then((response) => response.text());
    expect(twiml).toContain(
      `<Dial callerId="${demoLine.number}">+306900000000</Dial>`,
    );
    // An ordinary call keeps the caller's own number on the forwarded leg, as before.
    expect(await t.voice(demoLine, 8)).toContain("<Dial>+306900000000</Dial>");
  });

  test("a number that is no line here hears the Greek sorry", async () => {
    const t = fresh({ billing: false });
    expect(
      await t.voice({ ...demoLine, number: "+302109999999" }, 3),
    ).toContain('language="el-GR"');
  });
});

describe("the install's socket", () => {
  test("an unknown line token is refused", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const refused = (await t.desk("wrong")) as Response;
    expect(refused.status).toBe(401);
  });

  test("a known token connects and hears hello for its line", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    expect(desk.messages()[0]).toEqual({
      type: "hello",
      line: "demo-shop",
      number: "+302101234567",
    });
  });
});

describe("deployed before Twilio exists (19 Nov: Twilio waits for the first customer)", () => {
  test("lines can be added and installs connect; only Twilio's routes wait", async () => {
    const t = fresh({ billing: false, twilio: false });
    expect((await t.relay("/health")).status).toBe(200);
    expect((await t.admin("add", { line: demoLine })).status).toBe(200);
    const desk = await t.connectedDesk();
    expect(desk.messages()[0]).toMatchObject({
      type: "hello",
      line: "demo-shop",
    });
    const voice = await t.relay("/twilio/voice", { method: "POST", body: "" });
    expect(voice.status).toBe(503);
  });
});

describe("a call on the Workers relay", () => {
  test("is carried both ways, the media key works once, and the hand-over uses the line's fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const twiml = await t.voice(demoLine, 10);
    expect(twiml).toContain(
      '<Connect><Stream url="wss://blackark-phone.example.workers.dev/twilio/media/demo-shop">',
    );

    // A media socket with a made-up key is closed.
    const stranger = await t.media(twiml);
    stranger.send(
      JSON.stringify({
        event: "start",
        start: {
          callSid: callId(10),
          streamSid: "MZ0",
          customParameters: { key: "made-up" },
        },
      }),
    );
    await until(() => stranger.readyState === 3);

    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 10);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: callId(10),
      from: caller,
      to: demoLine.number,
    });

    // The key is single use: a second stream with it is closed.
    const again = await t.media(twiml);
    t.start(again, twiml, 10, "MZ2");
    await until(() => again.readyState === 3);

    twilio.send(JSON.stringify({ event: "media", media: { payload: "AAAA" } }));
    await until(() => desk.messages().some((m) => m.type === "media"));
    expect(desk.messages().find((m) => m.type === "media")).toEqual({
      type: "media",
      callId: callId(10),
      payload: "AAAA",
    });
    desk.send(
      JSON.stringify({ type: "media", callId: callId(10), payload: "BBBB" }),
    );
    await until(() => twilio.messages().some((m) => m.event === "media"));
    expect(twilio.messages().find((m) => m.event === "media")).toEqual({
      event: "media",
      streamSid: "MZ1",
      media: { payload: "BBBB" },
    });

    // The install asks for a hand-over; the number is the line's, not one the install sent.
    desk.send(
      JSON.stringify({
        type: "transfer",
        callId: callId(10),
        to: "+15550000000",
      }),
    );
    await until(() => t.twilio.length > 0);
    expect(t.twilio[0]?.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls/${callId(10)}.json`,
    );
    expect(decoded(t.twilio[0]?.body ?? "")).toContain(
      "<Dial>+306900000000</Dial>",
    );
    expect(decoded(t.twilio[0]?.body ?? "")).not.toContain("15550000000");

    twilio.send(JSON.stringify({ event: "stop" }));
    await until(() => desk.messages().some((m) => m.type === "call.end"));
    twilio.close();
    await Bun.sleep(10);
    expect(desk.messages().filter((m) => m.type === "call.end").length).toBe(1);
    expect(t.logs.some((line) => line.includes("started"))).toBe(true);
  });

  test("the install's heartbeat is answered by the runtime, without waking the line's object", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const state = t.env.LINE.state("demo-shop");
    const woken = state.messages;
    desk.send('{"type":"ping"}');
    await until(() => desk.received.includes('{"type":"pong"}'));
    expect(state.messages).toBe(woken);
  });

  test("a call goes on after the line's object is evicted (hibernation)", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const twiml = await t.voice(demoLine, 11);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 11);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.env.LINE.evict("demo-shop");
    desk.send(
      JSON.stringify({ type: "media", callId: callId(11), payload: "CCCC" }),
    );
    await until(() => twilio.messages().some((m) => m.event === "media"));
    twilio.send(JSON.stringify({ event: "media", media: { payload: "DDDD" } }));
    await until(() => desk.messages().some((m) => m.payload === "DDDD"));
  });

  test("when the install drops mid-call, the caller goes to the fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const twiml = await t.voice(demoLine, 12);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 12);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.close(1006, "gone");
    await until(() => t.twilio.length > 0);
    expect(decoded(t.twilio[0]?.body ?? "")).toContain(
      "<Dial>+306900000000</Dial>",
    );
  });

  test("a newer install for the line replaces the older one (code 4000)", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const older = await t.connectedDesk();
    await t.connectedDesk();
    await until(() => older.readyState === 3);
    expect(older.closed?.code).toBe(4000);
  });
});

const billedLine: Line = {
  ...demoLine,
  name: "billed-shop",
  number: "+302101111111",
  fallback: "+306911111111",
};

/** A billed line, its install connected (the relay then knows the balance). */
async function billed(options: Parameters<typeof setup>[0] = {}) {
  const t = fresh({ timing: { minuteMs: 300, marginMs: 100 }, ...options });
  await t.admin("add", { line: billedLine });
  await t.admin("bill", { name: "billed-shop", customerId: "demo-phone" });
  return t;
}
async function deskWithBalance(t: ReturnType<typeof setup>) {
  const desk = await t.connectedDesk();
  await until(() => desk.messages().some((m) => m.type === "phone.balance"));
  return desk;
}

describe("the prepaid balance on the Workers relay", () => {
  test("with Twilio not set yet, a billed install still gets its balance and top-up link", async () => {
    const t = await billed({ balance: 23_400, twilio: false });
    const desk = await deskWithBalance(t);
    expect(desk.messages().at(-1)).toMatchObject({
      type: "phone.balance",
      balanceMils: 23_400,
      state: "ok",
      topUpUrl:
        "https://blackark.example/checkin/buy/?topup=1&customer=demo-phone",
    });
  });

  test("a call through a SIP Domain is charged like any other (Security Engineer, PR 250)", async () => {
    const t = await billed({ balance: 10_000 });
    const user = "l00112233445566778899aabb";
    await t.admin("sip", {
      name: billedLine.name,
      sip: `${user}@blackark.sip.twilio.com`,
    });
    const desk = await deskWithBalance(t);
    const to = `sip:${user}@blackark.sip.twilio.com`;
    const twiml = await t
      .post("/twilio/voice", {
        AccountSid: accountSid,
        CallSid: callId(26),
        From: "sip:+306912345678@zadarma.example",
        To: to,
      })
      .then((response) => response.text());
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 26);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.asked.length = 0;
    expect(
      (
        await t.post("/twilio/status", {
          AccountSid: accountSid,
          CallSid: callId(26),
          CallStatus: "completed",
          CallDuration: "75",
          From: "sip:+306912345678@zadarma.example",
          To: to,
        })
      ).status,
    ).toBe(204);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: callId(26),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 129);
  });

  test("a balance that cannot pay a first minute: busy (not answered, so Twilio does not bill it)", async () => {
    const t = await billed({ balance: 128 });
    await deskWithBalance(t);
    expect(await t.voice(billedLine, 20)).toContain('<Reject reason="busy"/>');
    // With no install, the first minute includes the forwarded leg (129 + 193 mobile).
    const offline = await billed({ balance: 321 });
    expect(await offline.voice(billedLine, 21)).toContain(
      '<Reject reason="busy"/>',
    );
    offline.bank.balance = 322;
    expect(await offline.voice(billedLine, 22)).toContain(
      `<Dial action="${base}/twilio/dialed">+306911111111</Dial>`,
    );
  });

  test("the balance goes to the install on every incoming call, so a top-up shows with the next call", async () => {
    const t = await billed({ balance: 0 });
    const desk = await deskWithBalance(t);
    expect(desk.messages().at(-1)).toMatchObject({ state: "empty" });
    t.bank.balance = 23_400;
    t.asked.length = 0;
    const twiml = await t.voice(billedLine, 23);
    expect(twiml).toContain("<Connect><Stream");
    // A billed call is put through only by a transfer that first sets its minute aside.
    expect(twiml).toContain("</Connect><Hangup/>");
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    expect(JSON.stringify(t.asked)).not.toContain(caller);
    await until(() =>
      desk
        .messages()
        .some((m) => m.type === "phone.balance" && m.balanceMils === 23_400),
    );
  });

  test("a call answered is charged per part: its incoming seconds, then the forwarded leg at the rate of the number it rang", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const twiml = await t.voice(billedLine, 24);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 24);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "transfer", callId: callId(24) }));
    await until(() => t.twilio.length > 0);
    expect(decoded(t.twilio[0]?.body ?? "")).toContain(
      `<Dial action="${base}/twilio/dialed">+306911111111</Dial>`,
    );
    t.asked.length = 0;
    expect(await (await t.dialed(billedLine, 24, 61)).text()).toContain(
      "<Hangup/>",
    );
    expect((await t.status(billedLine, 24, "completed", 75)).status).toBe(204);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: callId(24),
        parts: [{ kind: "mobile", seconds: 61 }],
      },
      {
        action: "charge",
        customerId: "demo-phone",
        callId: callId(24),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    // 2 mobile minutes and 2 incoming ones; the install hears the new balance.
    expect(t.bank.balance).toBe(10_000 - 2 * 193 - 2 * 129);
    await until(() =>
      desk.messages().some((m) => m.balanceMils === 10_000 - 2 * 193 - 2 * 129),
    );
  });

  test("an unanswered call is not charged", async () => {
    const t = await billed({ balance: 10_000 });
    await t.voice(billedLine, 25);
    t.asked.length = 0;
    await t.status(billedLine, 25, "no-answer", 0);
    expect(t.asked).toEqual([]);
  });

  test("the next minute is set aside before it starts; when it cannot be, the caller hears one Greek sentence and the call ends", async () => {
    // 300 pays two minutes at 129 (258), not a third.
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    const twiml = await t.voice(billedLine, 26);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 26);
    // At 200 ms the second minute is set aside: what is left (42) cannot pay another call.
    await Bun.sleep(250);
    expect(t.twilio).toEqual([]);
    expect(await t.voice(billedLine, 27)).toContain('<Reject reason="busy"/>');
    // At 500 ms the third cannot be: the call is cut before it starts.
    await until(() => t.twilio.length > 0);
    const ended = decoded(t.twilio[0]?.body ?? "");
    expect(t.twilio[0]?.url).toContain(`/Calls/${callId(26)}.json`);
    expect(ended).toContain("Ο διαθέσιμος χρόνος της γραμμής τελείωσε");
    expect(ended).toContain("<Hangup/>");
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.ending" && m.callId === callId(26)),
    ).toBe(true);
    // Nothing more happens to it.
    await Bun.sleep(400);
    expect(t.twilio.length).toBe(1);
  });

  test("a low or used-up balance is asked again by alarm with no call; one that is fine is not", async () => {
    const t = await billed({
      balance: 0,
      timing: { minuteMs: 300, marginMs: 100, refreshMs: 150 },
    });
    const desk = await deskWithBalance(t);
    t.bank.balance = 23_400;
    await until(() =>
      desk.messages().some((m) => m.balanceMils === 23_400 && m.state === "ok"),
    );
    // Now "ok": no more asking until a call or a charge says otherwise.
    await Bun.sleep(50);
    t.asked.length = 0;
    await Bun.sleep(400);
    expect(t.asked).toEqual([]);
  });

  test("blackark.uk down: ONE call on the last balance known, then busy until it answers; BlackArk's alert once", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    t.bank.reachable = false;
    expect(await t.voice(billedLine, 30)).toContain("<Connect>");
    expect(await t.voice(billedLine, 31)).toContain('<Reject reason="busy"/>');
    expect(await t.voice(billedLine, 32)).toContain('<Reject reason="busy"/>');
    const alerts = async () =>
      ((await (await t.admin("alerts", {})).json()) as { alerts: unknown[] })
        .alerts;
    expect(await alerts()).toMatchObject([
      {
        subject: "ArkAgent phone relay: blackark.uk is not answering",
        outcome: "recorded only (no mailbox set up)",
      },
    ]);
    t.bank.reachable = true;
    expect(await t.voice(billedLine, 33)).toContain("<Connect>");
    // A new outage within the hour: the one call again, but no second alert.
    t.bank.reachable = false;
    expect(await t.voice(billedLine, 34)).toContain("<Connect>");
    expect(await t.voice(billedLine, 35)).toContain('<Reject reason="busy"/>');
    expect((await alerts()).length).toBe(1);
  });

  test("the alert email goes over a Workers TCP socket, TLS from the first byte, port 465", async () => {
    const mail = mailServer();
    const t = await billed({
      balance: 10_000,
      alerts: true,
      connect: mail.connect,
    });
    await deskWithBalance(t);
    t.bank.reachable = false;
    await t.voice(billedLine, 39);
    expect(mail.opened).toEqual([
      { hostname: "mail.example", port: 465, tls: "on" },
    ]);
    expect(mail.said).toContain("MAIL FROM:<alerts@blackark.example>");
    expect(mail.said).toContain("RCPT TO:<ops@blackark.example>");
    expect(mail.said.join("\n")).not.toContain("+3069");
    const { alerts } = (await (await t.admin("alerts", {})).json()) as {
      alerts: { outcome: string }[];
    };
    expect(alerts[0]?.outcome).toBe("sent");
  });

  test("blackark.uk down and no balance ever known: busy", async () => {
    const t = await billed({ balance: 10_000, reachable: false });
    expect(await t.voice(billedLine, 36)).toContain('<Reject reason="busy"/>');
  });

  test("a charge blackark.uk did not take is held against the balance and sent again by alarm", async () => {
    const t = await billed({
      balance: 300,
      timing: { minuteMs: 300, marginMs: 100, retryMs: 100 },
    });
    await deskWithBalance(t);
    await t.voice(billedLine, 37);
    t.bank.reachable = false;
    await t.status(billedLine, 37, "completed", 90);
    t.bank.reachable = true;
    // 300 less the unsent 2 minutes (258) cannot pay a new call's first minute (129).
    expect(await t.voice(billedLine, 38)).toContain('<Reject reason="busy"/>');
    t.asked.length = 0;
    await until(() => t.asked.some((m) => m.action === "charge"));
    expect(t.asked.find((m) => m.action === "charge")).toMatchObject({
      callId: callId(37),
      parts: [{ kind: "incoming", seconds: 90 }],
    });
    expect(t.bank.balance).toBe(300 - 2 * 129);
  });

  test("a second billed line for the same customer is refused (the balance cannot be spent twice)", async () => {
    const t = await billed();
    await t.admin("add", {
      line: { ...demoLine, tokenSha256: "0".repeat(64) },
    });
    const refused = await t.admin("bill", {
      name: "demo-shop",
      customerId: "demo-phone",
    });
    expect(refused.status).toBe(409);
  });
});

describe("the admin door", () => {
  test("is closed without the admin token", async () => {
    const t = fresh({ billing: false });
    expect((await t.admin("add", { line: demoLine }, "wrong")).status).toBe(
      404,
    );
    expect((await t.admin("lines", {}, "wrong")).status).toBe(404);
  });

  test("a removed line's install is let go and cannot connect again", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    await t.admin("remove", { name: "demo-shop" });
    await until(() => desk.readyState === 3);
    expect(((await t.desk()) as Response).status).toBe(401);
  });
});

export type { FakeSocket };

/** The `dial.result` the install hears for one request. */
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
const created = (t: ReturnType<typeof setup>) =>
  t.twilio.filter((entry) => entry.url.endsWith("/Calls.json"));

describe("outgoing calls on the Workers relay (v0.1.72)", () => {
  test("the relay dials from the line's own number, streams the call to the install, and charges it at the landline rate", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    t.asked.length = 0;
    dial(desk, "request-0001", "+302107654321");
    const result = await dialResult(desk, "request-0001");
    expect(result).toMatchObject({ ok: true, callId: callId(900) });
    // It asked blackark.uk first, and never with the number dialled.
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    const [request] = created(t);
    expect(request?.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`,
    );
    const form = new URLSearchParams(request?.body ?? "");
    expect(form.get("To")).toBe("+302107654321");
    expect(form.get("From")).toBe(billedLine.number);
    expect(form.get("StatusCallback")).toBe(`${base}/twilio/status`);
    const twiml = form.get("Twiml") ?? "";
    expect(twiml).toContain("<Connect><Stream");
    expect(twiml).toContain('<Parameter name="direction" value="outgoing"/>');
    // The first landline minute is set aside before the call is dialled.
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 900);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toMatchObject({
      callId: callId(900),
      direction: "outgoing",
      requestId: "request-0001",
    });
    t.asked.length = 0;
    await t.outgoingStatus(billedLine, 900, "completed", 61);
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

  test("a mobile number is charged at the mobile rate; an unanswered call is not charged", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0002", "+306912345678");
    expect(await dialResult(desk, "request-0002")).toMatchObject({ ok: true });
    t.asked.length = 0;
    await t.outgoingStatus(billedLine, 900, "completed", 30);
    expect(t.asked[0]).toMatchObject({
      parts: [{ kind: "mobile", seconds: 30 }],
    });
    dial(desk, "request-0003", "+306912345678");
    expect(await dialResult(desk, "request-0003")).toMatchObject({ ok: true });
    t.asked.length = 0;
    await t.outgoingStatus(billedLine, 901, "no-answer", 0);
    expect(t.asked).toEqual([]);
  });

  test("premium-rate, short, foreign and malformed numbers are never dialled", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const refused = [
      "+30901234567", // premium rate
      "+308011234567", // shared cost
      "1234", // short code
      "+44700000000", // outside Greece
      "6912345678", // not E.164
      "+302107654321;+30901",
    ];
    for (const [i, to] of refused.entries()) {
      dial(desk, `refused-${i}-xxxx`, to);
      expect(await dialResult(desk, `refused-${i}-xxxx`)).toMatchObject({
        ok: false,
        reason: "number",
      });
    }
    expect(created(t)).toEqual([]);
  });

  test("a balance that cannot pay the first minute is not dialled", async () => {
    const t = await billed({ balance: 139 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0004", "+302107654321");
    expect(await dialResult(desk, "request-0004")).toMatchObject({
      ok: false,
      reason: "balance",
    });
    expect(created(t)).toEqual([]);
  });

  test("a line nobody pays for (not billed) dials nothing", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    dial(desk, "request-0005", "+302107654321");
    expect(await dialResult(desk, "request-0005")).toMatchObject({
      ok: false,
      reason: "not-billed",
    });
    expect(created(t)).toEqual([]);
  });

  test("blackark.uk not answering: nothing is dialled", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    t.bank.reachable = false;
    dial(desk, "request-0006", "+302107654321");
    expect(await dialResult(desk, "request-0006")).toMatchObject({
      ok: false,
      reason: "unreachable",
    });
    expect(created(t)).toEqual([]);
  });

  test("at most 2 outgoing calls at once, and 50 a day", async () => {
    const t = await billed({ balance: 100_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "live-0001", "+302107654321");
    dial(desk, "live-0002", "+302107654321");
    await dialResult(desk, "live-0002");
    dial(desk, "live-0003", "+302107654321");
    expect(await dialResult(desk, "live-0003")).toMatchObject({
      ok: false,
      reason: "limit-live",
    });
    // One ends: another may start.
    await t.outgoingStatus(billedLine, 900, "completed", 10);
    dial(desk, "live-0004", "+302107654321");
    expect(await dialResult(desk, "live-0004")).toMatchObject({ ok: true });
    let n = 902;
    await t.outgoingStatus(billedLine, 901, "no-answer", 0);
    await t.outgoingStatus(billedLine, n++, "no-answer", 0);
    // 3 placed so far today; 47 more reach the cap.
    for (let i = 0; i < 47; i++) {
      dial(desk, `day-${String(i).padStart(4, "0")}`, "+302107654321");
      expect(
        await dialResult(desk, `day-${String(i).padStart(4, "0")}`),
      ).toMatchObject({ ok: true });
      await t.outgoingStatus(billedLine, n++, "no-answer", 0);
    }
    dial(desk, "day-over", "+302107654321");
    expect(await dialResult(desk, "day-over")).toMatchObject({
      ok: false,
      reason: "limit-day",
    });
  });

  test("requests sent together still get at most 2 calls at once", async () => {
    const t = await billed({ balance: 100_000 });
    const desk = await deskWithBalance(t);
    const ids = ["burst-0001", "burst-0002", "burst-0003", "burst-0004"];
    for (const id of ids) dial(desk, id, "+302107654321");
    const results = [];
    for (const id of ids) results.push(await dialResult(desk, id));
    expect(results.filter((r) => r?.ok === true)).toHaveLength(2);
    expect(
      results.filter((r) => r?.ok === false && r.reason === "limit-live"),
    ).toHaveLength(2);
    expect(created(t)).toHaveLength(2);
  });

  test("when the next minute cannot be paid, the call ends before it starts", async () => {
    // 300 pays two landline minutes (280), not a third.
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0007", "+302107654321");
    await dialResult(desk, "request-0007");
    await until(() => t.twilio.length > 1, 2000);
    const ended = t.twilio.at(-1);
    expect(ended?.url).toContain(`/Calls/${callId(900)}.json`);
    expect(decoded(ended?.body ?? "")).toContain("<Hangup/>");
  });

  test("an install cannot put an outgoing call through to the fallback; it is hung up instead", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0008", "+302107654321");
    await dialResult(desk, "request-0008");
    const twiml =
      new URLSearchParams(created(t)[0]?.body ?? "").get("Twiml") ?? "";
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 900);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "transfer", callId: callId(900) }));
    await until(() => t.twilio.length > 1);
    const body = decoded(t.twilio.at(-1)?.body ?? "");
    expect(body).not.toContain("<Dial");
    expect(body).toContain("<Hangup/>");
  });
});

describe("changing a line's provider (Security Engineer, #109)", () => {
  test("is refused while the line has a call, and allowed once the call has ended", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const twiml = await t.voice(billedLine, 70);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 70);
    await until(() => desk.messages().some((m) => m.type === "call.start"));

    const refused = await t.admin("provider", {
      name: "billed-shop",
      provider: "plivo",
    });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain(
      "has a call in progress",
    );

    // The call ends as usual: charged, on Twilio's routes.
    t.asked.length = 0;
    twilio.close(1000, "stop");
    expect((await t.status(billedLine, 70, "completed", 30)).status).toBe(204);
    expect(t.asked.some((a) => a.action === "charge")).toBe(true);

    const allowed = await t.admin("provider", {
      name: "billed-shop",
      provider: "plivo",
    });
    expect(allowed.status).toBe(200);
  });

  test("a socket nobody has started a call on does not make the line busy (re-check, L-a)", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    const twiml = await t.voice(billedLine, 74);
    // The call ends unanswered, so nothing is pending; a stranger's socket stays open.
    expect((await t.status(billedLine, 74, "no-answer", 0)).status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const stranger = await t.media(twiml);
    expect(stranger.readyState).toBe(1);
    const allowed = await t.admin("provider", {
      name: "billed-shop",
      provider: "plivo",
    });
    expect(allowed.status).toBe(200);
  });

  test("removing or replacing a line is refused while it has a call, too (re-check, L-d)", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const twiml = await t.voice(billedLine, 75);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 75);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect((await t.admin("remove", { name: "billed-shop" })).status).toBe(409);
    expect((await t.admin("add", { line: billedLine })).status).toBe(409);
  });

  test("is refused while a call has been answered but its audio has not connected yet", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    await t.voice(billedLine, 71);
    const refused = await t.admin("provider", {
      name: "billed-shop",
      provider: "vonage",
    });
    expect(refused.status).toBe(409);
  });
});

describe("audio sockets that never start a call (Security Engineer, #109)", () => {
  test("are closed after a short while, and a started call's socket is kept", async () => {
    const t = fresh({ billing: false, timing: { idleMediaMs: 150 } });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const twiml = await t.voice(demoLine, 72);
    const idle = await t.media(twiml);
    const twilio = await t.media(twiml);
    t.start(twilio, twiml, 72);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    await until(() => idle.readyState === 3, 3000);
    expect(idle.closed?.code).toBe(1008);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(twilio.readyState).toBe(1);
  });

  test("a stranger opening many sockets on a line never closes a call's own (Security Engineer re-check, L-b)", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const desk = await t.connectedDesk();
    const twiml = await t.voice(demoLine, 73);
    const twilio = await t.media(twiml);
    const strangers: FakeSocket[] = [];
    for (let i = 0; i < 12; i++) strangers.push(await t.media(twiml));
    expect(twilio.readyState).toBe(1);
    t.start(twilio, twiml, 73);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
  });
});

describe("webhook bodies (Security Engineer, #109)", () => {
  test("a body declared larger than any provider sends is refused before it is read", async () => {
    const t = fresh({ billing: false });
    for (const path of [
      "/twilio/voice",
      "/telnyx/webhook",
      "/plivo/answer",
      "/vonage/event",
      "/signalwire/voice",
    ]) {
      const answer = await t.relay(path, {
        method: "POST",
        headers: { "content-length": String(1024 * 1024) },
        body: "x",
      });
      expect(answer.status).toBe(413);
    }
  });
});
