/**
 * A line at SignalWire on the Workers relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not tied to
 * Twilio). SignalWire's Compatibility API (cXML) is Twilio's contract with its own key, its own
 * account id and its own address; these tests hold the SignalWire line to the same rules as a Twilio
 * one, over the stand-ins in `harness.ts`. Nothing leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import type { Line } from "../core";
import { runCli } from "./cli";
import {
  accountSid,
  adminToken,
  authToken,
  base,
  caller,
  demoLine,
  hmacSha1,
  setup,
  signalwire,
  swCallId,
  until,
} from "./harness";
import { billingCallId } from "./signalwire";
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
  const t = setup({ signalwire: true, ...options });
  made.push(t);
  return t;
}

const swLine: Line = {
  ...demoLine,
  name: "sw-shop",
  number: "+302102222222",
  fallback: "+306922222222",
  provider: "signalwire",
};

/**
 * SignalWire's signature on a cXML webhook, as its Compatibility SDK computes it: HMAC-SHA1 with the
 * project's Signing Key over the URL and the form's fields sorted, each name then value, base64.
 */
function swSignature(
  url: string,
  params: Record<string, string>,
  key = signalwire.signingKey,
) {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((name) => name + params[name])
      .join("");
  return createHmac("sha1", key).update(data).digest("base64");
}

/** A webhook as SignalWire sends it, signed unless told otherwise. */
function swPost(
  t: ReturnType<typeof setup>,
  path: string,
  params: Record<string, string>,
  headers: Record<string, string> | null = {
    "x-signalwire-signature": swSignature(`${base}${path}`, params),
  },
) {
  return t.relay(path, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(headers ?? {}),
    },
    body: new URLSearchParams(params).toString(),
  });
}

const voiceForm = (n: number, line = swLine) => ({
  AccountSid: signalwire.projectId,
  CallSid: swCallId(n),
  From: caller,
  To: line.number,
  Direction: "inbound",
  CallStatus: "ringing",
});

describe("SignalWire's webhooks", () => {
  test("a webhook signed with the project's Signing Key is taken; unsigned, badly signed, another key's or another project's is refused", async () => {
    const t = fresh({ billing: false });
    expect((await t.admin("add", { line: swLine })).status).toBe(200);
    const form = voiceForm(1);
    expect((await swPost(t, "/signalwire/voice", form)).status).toBe(200);
    // No signature at all.
    expect((await swPost(t, "/signalwire/voice", form, null)).status).toBe(403);
    expect(
      (
        await swPost(t, "/signalwire/voice", form, {
          "x-signalwire-signature": "bad",
        })
      ).status,
    ).toBe(403);
    // Signed with something other than the Signing Key (the API token, or Twilio's auth token).
    for (const key of [signalwire.apiToken, authToken])
      expect(
        (
          await swPost(t, "/signalwire/voice", form, {
            "x-signalwire-signature": swSignature(
              `${base}/signalwire/voice`,
              form,
              key,
            ),
          })
        ).status,
      ).toBe(403);
    // Another SignalWire project, correctly signed.
    const other = {
      ...form,
      AccountSid: "11111111-2222-4333-8444-555555555555",
    };
    expect((await swPost(t, "/signalwire/voice", other)).status).toBe(403);
    // A field changed after signing.
    expect(
      (
        await swPost(
          t,
          "/signalwire/voice",
          { ...form, To: "+302109999999" },
          {
            "x-signalwire-signature": swSignature(
              `${base}/signalwire/voice`,
              form,
            ),
          },
        )
      ).status,
    ).toBe(403);
  });

  test("SignalWire's own schemes are both accepted: the legacy X-Twilio-Signature header, and hex over the raw body", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    const form = voiceForm(2);
    expect(
      (
        await swPost(t, "/signalwire/voice", form, {
          "x-twilio-signature": swSignature(`${base}/signalwire/voice`, form),
        })
      ).status,
    ).toBe(200);
    const raw = new URLSearchParams(form).toString();
    const hex = createHmac("sha1", signalwire.signingKey)
      .update(`${base}/signalwire/voice${raw}`)
      .digest("hex");
    expect(
      (
        await t.relay("/signalwire/voice", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-signalwire-signature": hex,
          },
          body: raw,
        })
      ).status,
    ).toBe(200);
  });

  test("a SignalWire line answers only SignalWire, and a Twilio line only Twilio", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    await t.admin("add", { line: demoLine });
    // A Twilio-signed webhook for the SignalWire line: the Greek sorry, nothing reaches the line.
    const viaTwilio = {
      AccountSid: accountSid,
      CallSid: `CA${"5".repeat(32)}`,
      From: caller,
      To: swLine.number,
    };
    expect(await (await t.post("/twilio/voice", viaTwilio)).text()).toContain(
      'language="el-GR"',
    );
    // A SignalWire-signed webhook for the Twilio line: the same.
    expect(
      await (
        await swPost(t, "/signalwire/voice", voiceForm(3, demoLine))
      ).text(),
    ).toContain('language="el-GR"');
    expect(t.twilio).toEqual([]);
  });

  test("with SignalWire not set up, its routes answer 503 and Twilio's work as before", async () => {
    const t = fresh({ billing: false, signalwire: false });
    await t.admin("add", { line: demoLine });
    expect((await swPost(t, "/signalwire/voice", voiceForm(4))).status).toBe(
      503,
    );
    expect(await t.voice(demoLine, 4)).toContain("<Dial>+306900000000</Dial>");
  });

  test("Twilio's signature check is unchanged: SignalWire's key does not open Twilio's routes", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: demoLine });
    const params = {
      AccountSid: accountSid,
      CallSid: `CA${"6".repeat(32)}`,
      From: caller,
      To: demoLine.number,
    };
    expect(
      (
        await t.post(
          "/twilio/voice",
          params,
          swSignature(`${base}/twilio/voice`, params),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await t.post(
          "/twilio/voice",
          params,
          await hmacSha1(authToken, `${base}/twilio/voice`, params),
        )
      ).status,
    ).toBe(200);
  });
});

describe("a call on a SignalWire line", () => {
  test("with no install connected, it goes to the line's fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    const cxml = await (
      await swPost(t, "/signalwire/voice", voiceForm(10))
    ).text();
    expect(cxml).toContain("<Dial>+306922222222</Dial>");
    expect(cxml).not.toContain("<Stream");
  });

  test("is carried both ways, and a hand-over goes through SignalWire's API to the line's own fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    const desk = await t.connectedDesk();
    const cxml = await (
      await swPost(t, "/signalwire/voice", voiceForm(11))
    ).text();
    expect(cxml).toContain(
      '<Connect><Stream url="wss://blackark-phone.example.workers.dev/signalwire/media/sw-shop">',
    );
    const stream = await t.media(cxml);
    swStart(stream, cxml, 11);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: swCallId(11),
      from: caller,
      to: swLine.number,
    });
    stream.send(JSON.stringify({ event: "media", media: { payload: "AAAA" } }));
    await until(() => desk.messages().some((m) => m.type === "media"));
    desk.send(
      JSON.stringify({ type: "media", callId: swCallId(11), payload: "BBBB" }),
    );
    await until(() => stream.messages().some((m) => m.event === "media"));
    expect(stream.messages().find((m) => m.event === "media")).toEqual({
      event: "media",
      streamSid: "MZsw",
      media: { payload: "BBBB" },
    });

    // The install asks for a hand-over (and names a number of its own, which is ignored).
    desk.send(
      JSON.stringify({
        type: "transfer",
        callId: swCallId(11),
        to: "+15550000000",
      }),
    );
    await until(() => t.twilio.length > 0);
    const moved = t.twilio[0];
    expect(moved?.url).toBe(
      `https://${signalwire.space}/api/laml/2010-04-01/Accounts/${signalwire.projectId}/Calls/${swCallId(11)}.json`,
    );
    expect(moved?.authorization).toBe(swBasic);
    const next = new URLSearchParams(moved?.body ?? "").get("Url") ?? "";
    expect(next).toStartWith(`${base}/signalwire/next/sw-shop?k=`);
    expect(moved?.body).not.toContain("Twiml");
    // SignalWire fetches the cXML: signed, for this call, once.
    const path = next.slice(base.length);
    const fetchForm = {
      AccountSid: signalwire.projectId,
      CallSid: swCallId(11),
    };
    expect((await swPost(t, path, fetchForm, null)).status).toBe(403);
    expect(
      await (
        await swPost(t, path, { ...fetchForm, CallSid: swCallId(99) })
      ).text(),
    ).toContain("<Hangup/>");
    // The wrong call's try used the key up too: a key is good for one fetch.
    const again = await (async () => {
      desk.send(JSON.stringify({ type: "transfer", callId: swCallId(11) }));
      await until(() => t.twilio.length > 1);
      return (
        new URLSearchParams(t.twilio[1]?.body ?? "").get("Url") ?? ""
      ).slice(base.length);
    })();
    const handed = await (await swPost(t, again, fetchForm)).text();
    expect(handed).toContain("<Dial>+306922222222</Dial>");
    expect(handed).not.toContain("15550000000");
    expect(await (await swPost(t, again, fetchForm)).text()).toContain(
      "<Hangup/>",
    );

    stream.send(JSON.stringify({ event: "stop" }));
    await until(() => desk.messages().some((m) => m.type === "call.end"));
  });

  test("when the install drops mid-call, the caller goes to the fallback through SignalWire", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    const desk = await t.connectedDesk();
    const cxml = await (
      await swPost(t, "/signalwire/voice", voiceForm(12))
    ).text();
    const stream = await t.media(cxml);
    swStart(stream, cxml, 12);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.close(1006, "gone");
    await until(() => t.twilio.length > 0);
    expect(t.twilio[0]?.url).toContain(`/Calls/${swCallId(12)}.json`);
    const next = new URLSearchParams(t.twilio[0]?.body ?? "").get("Url") ?? "";
    expect(
      await (
        await swPost(t, next.slice(base.length), {
          AccountSid: signalwire.projectId,
          CallSid: swCallId(12),
        })
      ).text(),
    ).toContain("<Dial>+306922222222</Dial>");
  });

  test("the Greek sentences use SignalWire's Greek voice when COO set one", async () => {
    const t = fresh({ billing: false });
    (t.env as { SIGNALWIRE_SAY_VOICE?: string }).SIGNALWIRE_SAY_VOICE =
      "gcloud.el-GR-Standard-A";
    expect(
      await (
        await swPost(
          t,
          "/signalwire/voice",
          voiceForm(13, { ...swLine, number: "+302109999999" }),
        )
      ).text(),
    ).toContain('<Say language="el-GR" voice="gcloud.el-GR-Standard-A">');
  });
});

const billedSw: Line = {
  ...swLine,
  name: "sw-billed",
  number: "+302103333333",
  fallback: "+306933333333",
};

async function billed(options: Parameters<typeof setup>[0] = {}) {
  const t = fresh({ timing: { minuteMs: 300, marginMs: 100 }, ...options });
  await t.admin("add", { line: billedSw });
  await t.admin("bill", { name: billedSw.name, customerId: "demo-phone" });
  return t;
}
async function deskWithBalance(t: ReturnType<typeof setup>) {
  const desk = await t.connectedDesk();
  await until(() => desk.messages().some((m) => m.type === "phone.balance"));
  return desk;
}
/** The cXML SignalWire would fetch for a REST call the relay made. */
async function fetched(
  t: ReturnType<typeof setup>,
  entry: { body: string } | undefined,
  callSid: string,
) {
  const next = new URLSearchParams(entry?.body ?? "").get("Url") ?? "";
  return (
    await swPost(t, next.slice(base.length), {
      AccountSid: signalwire.projectId,
      CallSid: callSid,
    })
  ).text();
}

describe("the prepaid balance on a SignalWire line", () => {
  test("the name blackark.uk is given for a SignalWire call is Twilio's form, the same every time, and never the call's own", async () => {
    const id = swCallId(1);
    // As the coordinator set it (16 Dec 2026): CA + the first 32 hex of SHA-256("signalwire:" + id).
    const expected = `CA${createHash("sha256")
      .update(`signalwire:${id}`)
      .digest("hex")
      .slice(0, 32)}`;
    const named = await billingCallId(swLine, id);
    expect(named).toBe(expected);
    expect(named).toMatch(/^CA[0-9a-f]{32}$/);
    expect(await billingCallId(swLine, id)).toBe(named);
    expect(await billingCallId(swLine, swCallId(2))).not.toBe(named);
    // A Twilio call keeps its own id; a SignalWire id that looks like it is still renamed.
    const twilioId = `CA${"a".repeat(32)}`;
    expect(await billingCallId(demoLine, twilioId)).toBe(twilioId);
    expect(await billingCallId(swLine, twilioId)).not.toBe(twilioId);
  });

  test("a balance that cannot pay a first minute: busy; with no install, the first minute includes the forwarded leg", async () => {
    const t = await billed({ balance: 128 });
    await deskWithBalance(t);
    expect(
      await (
        await swPost(t, "/signalwire/voice", voiceForm(20, billedSw))
      ).text(),
    ).toContain('<Reject reason="busy"/>');
    const offline = await billed({ balance: 321 });
    expect(
      await (
        await swPost(offline, "/signalwire/voice", voiceForm(21, billedSw))
      ).text(),
    ).toContain('<Reject reason="busy"/>');
    offline.bank.balance = 322;
    expect(
      await (
        await swPost(offline, "/signalwire/voice", voiceForm(22, billedSw))
      ).text(),
    ).toContain(
      `<Dial action="${base}/signalwire/dialed">+306933333333</Dial>`,
    );
  });

  test("a call is charged at its end per part, the forwarded leg at its number's rate, under its Twilio-form name", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const cxml = await (
      await swPost(t, "/signalwire/voice", voiceForm(24, billedSw))
    ).text();
    expect(cxml).toContain("</Connect><Hangup/>");
    const stream = await t.media(cxml);
    swStart(stream, cxml, 24);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "transfer", callId: swCallId(24) }));
    await until(() => t.twilio.length > 0);
    expect(await fetched(t, t.twilio[0], swCallId(24))).toContain(
      `<Dial action="${base}/signalwire/dialed">+306933333333</Dial>`,
    );
    t.asked.length = 0;
    const named = await billingCallId(billedSw, swCallId(24));
    expect(
      await (
        await swPost(t, "/signalwire/dialed", {
          AccountSid: signalwire.projectId,
          CallSid: swCallId(24),
          DialCallStatus: "completed",
          DialCallDuration: "61",
          From: caller,
          To: billedSw.number,
        })
      ).text(),
    ).toContain("<Hangup/>");
    expect(
      (
        await swPost(t, "/signalwire/status", {
          AccountSid: signalwire.projectId,
          CallSid: swCallId(24),
          CallStatus: "completed",
          CallDuration: "75",
          Direction: "inbound",
          From: caller,
          To: billedSw.number,
        })
      ).status,
    ).toBe(204);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: named,
        parts: [{ kind: "mobile", seconds: 61 }],
      },
      {
        action: "charge",
        customerId: "demo-phone",
        callId: named,
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 193 - 2 * 129);
  });

  test("when the next minute cannot be paid, the caller hears the Greek sentence through SignalWire and the call ends", async () => {
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    const cxml = await (
      await swPost(t, "/signalwire/voice", voiceForm(26, billedSw))
    ).text();
    const stream = await t.media(cxml);
    swStart(stream, cxml, 26);
    await until(() => t.twilio.length > 0);
    expect(t.twilio[0]?.url).toContain(`/Calls/${swCallId(26)}.json`);
    const ended = await fetched(t, t.twilio[0], swCallId(26));
    expect(ended).toContain("Ο διαθέσιμος χρόνος της γραμμής τελείωσε");
    expect(ended).toContain("<Hangup/>");
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.ending" && m.callId === swCallId(26)),
    ).toBe(true);
  });
});

const dial = (desk: FakeSocket, requestId: string, to: string) =>
  desk.send(JSON.stringify({ type: "dial", requestId, to }));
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
const created = (t: ReturnType<typeof setup>) =>
  t.twilio.filter((entry) => entry.url.endsWith("/Calls.json"));

describe("outgoing calls on a SignalWire line", () => {
  test("SignalWire's API dials from the line's number with the project's credentials; the call streams to the install and is charged at the landline rate", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    t.asked.length = 0;
    dial(desk, "sw-request-01", "+302107654321");
    expect(await dialResult(desk, "sw-request-01")).toMatchObject({
      ok: true,
      callId: swCallId(900),
    });
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    const [request] = created(t);
    expect(request?.url).toBe(
      `https://${signalwire.space}/api/laml/2010-04-01/Accounts/${signalwire.projectId}/Calls.json`,
    );
    expect(request?.authorization).toBe(swBasic);
    const form = new URLSearchParams(request?.body ?? "");
    expect(form.get("To")).toBe("+302107654321");
    expect(form.get("From")).toBe(billedSw.number);
    expect(form.get("StatusCallback")).toBe(`${base}/signalwire/status`);
    expect(form.get("Timeout")).toBe("30");
    expect(form.get("Twiml")).toBeNull();
    // Answered: SignalWire fetches the cXML, which streams the call to the install.
    const cxml = await fetched(t, request, swCallId(900));
    expect(cxml).toContain(
      '<Connect><Stream url="wss://blackark-phone.example.workers.dev/signalwire/media/sw-billed">',
    );
    expect(cxml).toContain('<Parameter name="direction" value="outgoing"/>');
    const stream = await t.media(cxml);
    swStart(stream, cxml, 900);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toMatchObject({
      callId: swCallId(900),
      direction: "outgoing",
      requestId: "sw-request-01",
    });
    t.asked.length = 0;
    await swPost(t, "/signalwire/status", {
      AccountSid: signalwire.projectId,
      CallSid: swCallId(900),
      CallStatus: "completed",
      CallDuration: "61",
      Direction: "outbound-api",
      From: billedSw.number,
      To: "+302107654321",
    });
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: await billingCallId(billedSw, swCallId(900)),
        parts: [{ kind: "landline", seconds: 61 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 140);
  });

  test("the same checks as Twilio: Greek numbers only, one call per request id, 2 at once, the balance", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "sw-premium-01", "+30901234567");
    expect(await dialResult(desk, "sw-premium-01")).toMatchObject({
      ok: false,
      reason: "number",
    });
    dial(desk, "sw-abroad-001", "+44700000000");
    expect(await dialResult(desk, "sw-abroad-001")).toMatchObject({
      ok: false,
      reason: "number",
    });
    dial(desk, "sw-live-0001", "+302107654321");
    expect(await dialResult(desk, "sw-live-0001")).toMatchObject({ ok: true });
    // The same request again is not dialled again.
    desk.send(
      JSON.stringify({
        type: "dial",
        requestId: "sw-live-0001",
        to: "+302107654321",
      }),
    );
    await until(
      () =>
        desk
          .messages()
          .filter(
            (m) => m.type === "dial.result" && m.requestId === "sw-live-0001",
          ).length === 2,
    );
    expect(
      desk
        .messages()
        .filter(
          (m) => m.type === "dial.result" && m.requestId === "sw-live-0001",
        )[1],
    ).toMatchObject({ ok: false, reason: "failed" });
    dial(desk, "sw-live-0002", "+306912345678");
    expect(await dialResult(desk, "sw-live-0002")).toMatchObject({ ok: true });
    dial(desk, "sw-live-0003", "+302107654321");
    expect(await dialResult(desk, "sw-live-0003")).toMatchObject({
      ok: false,
      reason: "limit-live",
    });
    expect(created(t)).toHaveLength(2);

    const poor = await billed({ balance: 139 });
    const poorDesk = await deskWithBalance(poor);
    dial(poorDesk, "sw-poor-0001", "+302107654321");
    expect(await dialResult(poorDesk, "sw-poor-0001")).toMatchObject({
      ok: false,
      reason: "balance",
    });
    expect(created(poor)).toEqual([]);
  });

  test("with SignalWire not set up, a SignalWire line dials nothing", async () => {
    const t = await billed({ balance: 10_000, signalwire: false });
    const desk = await deskWithBalance(t);
    dial(desk, "sw-unset-001", "+302107654321");
    expect(await dialResult(desk, "sw-unset-001")).toMatchObject({
      ok: false,
      reason: "unavailable",
    });
    expect(created(t)).toEqual([]);
  });

  test("SignalWire takes no time limit, so the relay ends an outgoing call at 15 minutes itself", async () => {
    // A minute is 40 ms here: the 15th ends at 600 ms.
    const t = await billed({
      balance: 100_000,
      timing: { minuteMs: 40, marginMs: 10 },
    });
    const desk = await deskWithBalance(t);
    dial(desk, "sw-long-0001", "+302107654321");
    await dialResult(desk, "sw-long-0001");
    await Bun.sleep(400);
    expect(t.twilio.filter((e) => e.url.includes("/Calls/"))).toEqual([]);
    await until(() => t.twilio.some((e) => e.url.includes("/Calls/")), 3000);
    const cut = t.twilio.find((e) => e.url.includes("/Calls/"));
    expect(cut?.url).toContain(`/Calls/${swCallId(900)}.json`);
    expect(await fetched(t, cut, swCallId(900))).toContain(
      "Η κλήση τελειώνει τώρα",
    );
  });
});

describe("the line CLI for a SignalWire line", () => {
  test("add-line --provider signalwire, provider-line, and an unknown provider refused", async () => {
    const t = fresh({ billing: false });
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
          "sw-shop",
          "+302102222222",
          "+306922222222",
          "--provider",
          "signalwire",
        )
      ).code,
    ).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain(
      "sw-shop\t+302102222222\tfallback +306922222222\tnot billed\ton SignalWire",
    );
    expect(
      await (await swPost(t, "/signalwire/voice", voiceForm(40))).text(),
    ).toContain("<Dial>+306922222222</Dial>");
    expect((await run("provider-line", "sw-shop", "twilio")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).not.toContain("on SignalWire");
    expect(
      await (await swPost(t, "/signalwire/voice", voiceForm(41))).text(),
    ).toContain('language="el-GR"');
    expect((await run("provider-line", "sw-shop", "signalwire")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("on SignalWire");
    expect((await run("provider-line", "sw-shop", "acme")).code).toBe(1);
    expect(
      (await run("add-line", "x-shop", "+302104444444", "--provider", "acme"))
        .code,
    ).toBe(1);
  });
});

/** SignalWire's Basic credentials: the Project ID and the API token. */
const swBasic = `Basic ${Buffer.from(`${signalwire.projectId}:${signalwire.apiToken}`).toString("base64")}`;

/** Starts the stream SignalWire would, with the parameters the cXML gave. */
function swStart(
  socket: FakeSocket,
  cxml: string,
  n: number,
  callSid = swCallId(n),
) {
  const customParameters: Record<string, string> = {};
  for (const [, name, value] of cxml.matchAll(
    /<Parameter name="([^"]+)" value="([^"]+)"\/>/g,
  ))
    customParameters[name as string] = value as string;
  socket.send(
    JSON.stringify({ event: "connected", protocol: "Call", version: "0.2.0" }),
  );
  socket.send(
    JSON.stringify({
      event: "start",
      sequenceNumber: "1",
      start: {
        accountSid: signalwire.projectId,
        callSid,
        streamSid: "MZsw",
        tracks: ["inbound"],
        customParameters,
        mediaFormat: {
          encoding: "audio/x-mulaw",
          sampleRate: 8000,
          channels: 1,
        },
      },
    }),
  );
}

// ---- the Security Engineer's findings on SignalWire (S1, S2, 16 Dec 2026) ----------------------

/** SignalWire's REST API in front of the harness's stand-in: records each request, fails as told. */
function swRest(
  fail: (form: URLSearchParams, url: string) => boolean = () => false,
) {
  const seen: {
    url: string;
    form: URLSearchParams;
    redirect?: string;
    at: number;
  }[] = [];
  const api = (url: string, init: RequestInit) => {
    if (!url.startsWith(`https://${signalwire.space}/`)) return undefined;
    const form = new URLSearchParams(String(init.body ?? ""));
    seen.push({ url, form, redirect: init.redirect, at: Date.now() });
    return fail(form, url) ? new Response("{}", { status: 500 }) : undefined;
  };
  return { seen, api };
}
type Seen = ReturnType<typeof swRest>["seen"];
/** Requests that end the call: REST "Update a Call" with Status=completed. */
const ends = (seen: Seen, id: string) =>
  seen.filter(
    (entry) =>
      entry.url.endsWith(`/Calls/${id}.json`) &&
      entry.form.get("Status") === "completed",
  );
/** Requests that move the call to new cXML. */
const moves = (seen: Seen, id: string) =>
  seen.filter(
    (entry) =>
      entry.url.endsWith(`/Calls/${id}.json`) && entry.form.get("Url") !== null,
  );

/** A SignalWire call streamed to the install. */
async function streamed(
  t: ReturnType<typeof setup>,
  desk: FakeSocket,
  n: number,
  line = swLine,
) {
  const cxml = await (
    await swPost(t, "/signalwire/voice", voiceForm(n, line))
  ).text();
  const stream = await t.media(cxml);
  swStart(stream, cxml, n);
  await until(() =>
    desk
      .messages()
      .some((m) => m.type === "call.start" && m.callId === swCallId(n)),
  );
  return stream;
}

describe("S1: a SignalWire call is ended through REST Status=completed", () => {
  test("the install's hang-up ends the call with Status=completed, not through a cXML fetch", async () => {
    const rest = swRest();
    const t = fresh({ billing: false, api: rest.api });
    await t.admin("add", { line: swLine });
    const desk = await t.connectedDesk();
    await streamed(t, desk, 30);
    desk.send(JSON.stringify({ type: "hangup", callId: swCallId(30) }));
    await until(() => ends(rest.seen, swCallId(30)).length > 0);
    const [end] = ends(rest.seen, swCallId(30));
    expect(end?.form.toString()).toBe("Status=completed");
    expect(end?.redirect).toBe("manual");
    expect(moves(rest.seen, swCallId(30))).toEqual([]);
  });

  test("the time-up: the sentence through cXML, then Status=completed once it has had its time", async () => {
    // 200 pays one minute at 129; the next is due 400 ms in. The sentence has 1.2 s.
    const rest = swRest();
    const t = await billed({
      balance: 200,
      timing: { minuteMs: 2000, marginMs: 1600 },
      api: rest.api,
    });
    const desk = await deskWithBalance(t);
    await streamed(t, desk, 31, billedSw);
    await until(() => ends(rest.seen, swCallId(31)).length > 0, 4000);
    const [move] = moves(rest.seen, swCallId(31));
    const [end] = ends(rest.seen, swCallId(31));
    expect(move).toBeDefined();
    expect((end?.at ?? 0) - (move?.at ?? 0)).toBeGreaterThanOrEqual(1100);
  });

  test("if the sentence's redirect fails, Status=completed is sent at once", async () => {
    const rest = swRest(
      (form, url) => url.includes("/Calls/") && form.get("Url") !== null,
    );
    const t = await billed({
      balance: 200,
      timing: { minuteMs: 2000, marginMs: 1600 },
      api: rest.api,
    });
    const desk = await deskWithBalance(t);
    await streamed(t, desk, 32, billedSw);
    await until(() => ends(rest.seen, swCallId(32)).length > 0, 4000);
    const [move] = moves(rest.seen, swCallId(32));
    const [end] = ends(rest.seen, swCallId(32));
    expect(move).toBeDefined();
    expect((end?.at ?? 0) - (move?.at ?? 0)).toBeLessThan(600);
  });

  test("a Status=completed that fails is sent again at the next alarm, until the status callback says the call ended", async () => {
    const rest = swRest((form) => form.get("Status") === "completed");
    const t = await billed({ balance: 300, api: rest.api });
    const desk = await deskWithBalance(t);
    await streamed(t, desk, 33, billedSw);
    await until(() => ends(rest.seen, swCallId(33)).length >= 3, 4000);
    await swPost(t, "/signalwire/status", {
      AccountSid: signalwire.projectId,
      CallSid: swCallId(33),
      CallStatus: "completed",
      CallDuration: "61",
      Direction: "inbound",
      From: caller,
      To: billedSw.number,
    });
    await Bun.sleep(50);
    const sent = ends(rest.seen, swCallId(33)).length;
    await Bun.sleep(400);
    expect(ends(rest.seen, swCallId(33)).length).toBe(sent);
  });

  test("an outgoing call at its 15-minute cut ends with Status=completed even when the sentence's redirect fails", async () => {
    const rest = swRest(
      (form, url) => url.includes("/Calls/") && form.get("Url") !== null,
    );
    const t = await billed({
      balance: 100_000,
      timing: { minuteMs: 40, marginMs: 10 },
      api: rest.api,
    });
    const desk = await deskWithBalance(t);
    dial(desk, "sw-cut-00001", "+302107654321");
    expect(await dialResult(desk, "sw-cut-00001")).toMatchObject({ ok: true });
    await until(() => ends(rest.seen, swCallId(900)).length > 0, 3000);
  });

  test("every request to SignalWire's API with the project's credentials refuses to follow a redirect", async () => {
    const rest = swRest();
    const t = await billed({ balance: 10_000, api: rest.api });
    const desk = await deskWithBalance(t);
    await streamed(t, desk, 34, billedSw);
    desk.send(JSON.stringify({ type: "transfer", callId: swCallId(34) }));
    dial(desk, "sw-manual-001", "+302107654321");
    await dialResult(desk, "sw-manual-001");
    // A hand-over and a placed call: both REST requests carry the credentials.
    await until(() => rest.seen.length >= 2);
    expect(rest.seen.every((entry) => entry.redirect === "manual")).toBe(true);
  });
});

describe("S2: SignalWire call ids in upper case", () => {
  test("an upper-case call id is the same call as its lower-case form, and charged under the same name", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const upper = swCallId(35).toUpperCase();
    expect(upper).not.toBe(swCallId(35));
    const cxml = await (
      await swPost(t, "/signalwire/voice", {
        ...voiceForm(35, billedSw),
        CallSid: upper,
      })
    ).text();
    expect(cxml).toContain("<Connect><Stream");
    const stream = await t.media(cxml);
    swStart(stream, cxml, 35, upper);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")?.callId).toBe(
      swCallId(35),
    );
    t.asked.length = 0;
    await swPost(t, "/signalwire/status", {
      AccountSid: signalwire.projectId,
      CallSid: upper,
      CallStatus: "completed",
      CallDuration: "61",
      Direction: "inbound",
      From: caller,
      To: billedSw.number,
    });
    const named = await billingCallId(billedSw, swCallId(35));
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: named,
        parts: [{ kind: "incoming", seconds: 61 }],
      },
    ]);
    expect(await billingCallId(billedSw, upper)).toBe(named);
  });
});

describe("S3: which signature form to keep after the first live call", () => {
  test("the log says which of SignalWire's two signature forms each webhook used, for COO's first live call", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line: swLine });
    await swPost(t, "/signalwire/voice", voiceForm(37));
    expect(
      t.logs.filter((line) => line.includes("signed in the fields form")),
    ).toHaveLength(1);
    const form = voiceForm(38);
    const body = new URLSearchParams(form).toString();
    await swPost(t, "/signalwire/voice", form, {
      "x-signalwire-signature": createHmac("sha1", signalwire.signingKey)
        .update(`${base}/signalwire/voice${body}`)
        .digest("hex"),
    });
    expect(
      t.logs.filter((line) => line.includes("signed in the raw-body form")),
    ).toHaveLength(1);
  });

  test("an outgoing call whose id SignalWire writes in upper case is placed and known by its lower-case form", async () => {
    const t = await billed({
      balance: 10_000,
      api: (url) =>
        url.endsWith("/Calls.json")
          ? Response.json({ sid: swCallId(36).toUpperCase() }, { status: 201 })
          : undefined,
    });
    const desk = await deskWithBalance(t);
    dial(desk, "sw-upper-0001", "+302107654321");
    expect(await dialResult(desk, "sw-upper-0001")).toMatchObject({
      ok: true,
      callId: swCallId(36),
    });
  });
});
