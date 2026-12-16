/**
 * Vonage on the Workers phone relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not tied to Twilio),
 * under `bun test`, against stand-ins for the runtime, blackark.uk and Vonage's Voice API
 * (`vonage-harness.ts`). Nothing leaves this machine; it has NOT been tried on a real call.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { CALL_SID, type Line, MAX_CALL_MS, OUT_MAX_SECONDS } from "../core";
import { runCli } from "./cli";
import { DirectoryObject } from "./directory-object";
import { adminToken, base, demoLine, until } from "./harness";
import { type FakeSocket, FakeState, standInPlatform } from "./stand-ins";
import type { Env } from "./types";
import {
  callIdOfUuid,
  e164OfVonage,
  verifyVonageWebhook,
  vonageAppJwt,
} from "./vonage";
import {
  deskPayloadToL16,
  downsample16to8,
  l16ToDeskPayload,
  muLawDecode,
  muLawEncode,
  splitFrames,
  upsample8to16,
} from "./vonage-audio";
import {
  checkAppJwt,
  conversation,
  keys,
  REGION,
  signature,
  uuid,
  vonage,
  vonageCallId,
  vonageSetup,
} from "./vonage-harness";

const made: ReturnType<typeof vonageSetup>[] = [];
afterEach(() => {
  for (const t of made.splice(0)) {
    t.stop();
    // No caller's number in any log line, in either form.
    expect(
      t.logs.filter((line) => line.includes("3069") || line.includes("+30")),
    ).toEqual([]);
  }
});
function fresh(options: Parameters<typeof vonageSetup>[0] = {}) {
  const t = vonageSetup(options);
  made.push(t);
  return t;
}

const line: Line = { ...demoLine, provider: "vonage" };
const billedLine: Line = {
  ...demoLine,
  name: "billed-vonage",
  number: "+302101111111",
  fallback: "+306911111111",
  provider: "vonage",
};

/** A forwarded leg's own event route: `/vonage/dialed/<one-time key>`. */
const DIALED_URL = new RegExp(`^${base}/vonage/dialed/[A-Za-z0-9_-]{32}$`);

const b64 = (bytes: number[] | Uint8Array) =>
  btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// ---- audio ---------------------------------------------------------------------------------------

describe("audio between Vonage (16-bit linear PCM) and the install (μ-law 8 kHz)", () => {
  test("μ-law follows G.711: silence, the extremes, and every code decodes and re-encodes to itself", () => {
    expect(muLawEncode(0)).toBe(0xff);
    expect(muLawDecode(0xff)).toBe(0);
    expect(muLawDecode(0x7f)).toBe(0);
    expect(muLawDecode(0x80)).toBe(32124);
    expect(muLawDecode(0x00)).toBe(-32124);
    expect(muLawEncode(32767)).toBe(0x80);
    expect(muLawEncode(-32768)).toBe(0x00);
    for (let code = 0; code < 256; code++) {
      if (code === 0x7f) continue; // negative zero encodes as positive zero
      expect(muLawEncode(muLawDecode(code))).toBe(code);
    }
    // Encoding loses at most the quantisation step of its segment (under 3% above the smallest).
    for (const sample of [5, -5, 100, -1000, 4000, -12345, 30000]) {
      const back = muLawDecode(muLawEncode(sample));
      expect(Math.abs(back - sample)).toBeLessThanOrEqual(
        Math.max(8, Math.abs(sample) * 0.035),
      );
    }
  });

  test("16 kHz to 8 kHz and back keeps the length and a speech-band tone", () => {
    const n = 320;
    const tone = Int16Array.from({ length: n }, (_, i) =>
      Math.round(10_000 * Math.sin((2 * Math.PI * 440 * i) / 16_000)),
    );
    const low = downsample16to8(tone);
    expect(low.length).toBe(160);
    // Away from the frame's first sample, which has no neighbour before it.
    for (let i = 1; i < low.length; i++)
      expect(
        Math.abs(
          (low[i] ?? 0) -
            10_000 * Math.sin((2 * Math.PI * 440 * (2 * i)) / 16_000),
        ),
      ).toBeLessThan(200);
    const high = upsample8to16(low);
    expect(high.length).toBe(320);
    for (let i = 2; i < high.length - 2; i++)
      expect(Math.abs((high[i] ?? 0) - (tone[i] ?? 0))).toBeLessThan(500);
  });

  test("a Vonage frame becomes exactly the base64 μ-law 8 kHz an install gets from a Twilio call", () => {
    // 20 ms of silence: 320 bytes at 8 kHz, 640 at 16 kHz → 160 μ-law bytes, as Twilio sends.
    const silent = b64(new Array(160).fill(0xff));
    expect(l16ToDeskPayload(new Uint8Array(320), 8000)).toBe(silent);
    expect(l16ToDeskPayload(new Uint8Array(640), 16000)).toBe(silent);
    // Little-endian: 0x7d84 = 32132 → 0x80; 0x827c = -32132 → 0x00.
    expect(
      fromB64(
        l16ToDeskPayload(Uint8Array.from([0x84, 0x7d, 0x7c, 0x82]), 8000),
      ),
    ).toEqual(Uint8Array.from([0x80, 0x00]));
  });

  test("the install's μ-law becomes little-endian 16-bit PCM at the socket's rate, in 20 ms frames", () => {
    const pcm = deskPayloadToL16(b64([0xff, 0x00, 0x80]), 8000);
    expect([...pcm]).toEqual([0, 0, 0x84, 0x82, 0x7c, 0x7d]);
    expect(deskPayloadToL16(b64(new Array(160).fill(0xff)), 16000).length).toBe(
      640,
    );
    // 400 bytes at 8 kHz: one 320-byte frame, 80 kept for the next.
    const first = splitFrames(
      new Uint8Array(400).fill(1),
      new Uint8Array(),
      320,
    );
    expect(first.frames.map((f) => f.length)).toEqual([320]);
    expect(first.carry.length).toBe(80);
    const second = splitFrames(new Uint8Array(560).fill(2), first.carry, 320);
    expect(second.frames.map((f) => f.length)).toEqual([320, 320]);
    expect(second.frames[0]?.[79]).toBe(1);
    expect(second.frames[0]?.[80]).toBe(2);
    expect(second.carry.length).toBe(0);
  });
});

// ---- signatures and ids ---------------------------------------------------------------------------

describe("Vonage's signed webhooks", () => {
  const config = {
    apiKey: vonage.apiKey,
    applicationId: vonage.applicationId,
    signatureSecret: vonage.signatureSecret,
  };
  const body = JSON.stringify({ uuid: uuid(1), to: "302101234567" });
  const now = Math.floor(Date.now() / 1000);

  test("a webhook signed with the account's signature secret, over this body, is taken", async () => {
    expect(
      await verifyVonageWebhook(signature(body), body, config),
    ).toMatchObject({ iss: "Vonage", api_key: vonage.apiKey });
  });

  test("anything else is refused: unsigned, another secret, alg none or RS256, another account or application, old, expired, another body", async () => {
    const refused = [
      null,
      "",
      "Basic abc",
      signature(body, {}, { secret: "another-secret-another-secret-0000" }),
      signature(body, {}, { alg: "none" }),
      signature(body, {}, { alg: "RS256" }),
      signature(body, { api_key: "other123" }),
      signature(body, {
        application_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
      signature(body, { application_id: undefined }),
      signature(body, { iss: "someone" }),
      signature(body, { iat: now - 600 }),
      signature(body, { iat: now + 600 }),
      signature(body, { iat: "soon" }),
      signature(body, { exp: now - 1 }),
      signature(body, { payload_hash: undefined }),
      signature(`${body} `),
    ];
    for (const auth of refused)
      expect(await verifyVonageWebhook(auth, body, config)).toBeNull();
    // A token with its signature cut off.
    const cut = signature(body).split(".").slice(0, 2).join(".");
    expect(await verifyVonageWebhook(cut, body, config)).toBeNull();
  });

  test("a call's id is CA + 32 hex of SHA-256(vonage:uuid): stable, accepted by blackark.uk, never the uuid's own hex", async () => {
    const id = await callIdOfUuid(uuid(7));
    expect(id).toBe(vonageCallId(7));
    expect(id).toBe(await callIdOfUuid(uuid(7).toUpperCase()));
    expect(CALL_SID.test(id)).toBe(true);
    expect(id).not.toBe(`CA${uuid(7).replace(/-/g, "")}`);
    expect(id).not.toBe(await callIdOfUuid(uuid(8)));
    expect(id.slice(2)).toBe(
      createHash("sha256")
        .update(`vonage:${uuid(7)}`)
        .digest("hex")
        .slice(0, 32),
    );
    expect(await callIdOfUuid("not-a-uuid")).toBe("");
  });

  test("Vonage's numbers (no +) are read as E.164; anything else is no number", () => {
    expect(e164OfVonage("302101234567")).toBe("+302101234567");
    expect(e164OfVonage("+302101234567")).toBe("+302101234567");
    expect(e164OfVonage("Unknown")).toBe("");
    expect(e164OfVonage(undefined)).toBe("");
    expect(e164OfVonage("0302101234567")).toBe("");
  });

  test("the relay's application JWT is RS256 by the application's private key, short-lived", async () => {
    const jwt = await vonageAppJwt(vonage.applicationId, keys.privateKey);
    const claims = checkAppJwt(`Bearer ${jwt}`);
    expect(claims).toMatchObject({ application_id: vonage.applicationId });
    const iat = Number(claims?.iat);
    expect(Number(claims?.exp) - iat).toBeLessThanOrEqual(300);
    expect(typeof claims?.jti).toBe("string");
    // A key stored with its line breaks as \n (one line) works the same.
    const oneLine = await vonageAppJwt(
      vonage.applicationId,
      keys.privateKey.replace(/\n/g, "\\n"),
    );
    expect(checkAppJwt(`Bearer ${oneLine}`)).not.toBeNull();
  });
});

// ---- the line's provider -------------------------------------------------------------------------

function cli(t: ReturnType<typeof vonageSetup>) {
  return async (...args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(
      args,
      { out: (l) => out.push(l), err: (l) => err.push(l) },
      {
        relayUrl: base,
        adminToken,
        fetch: (input, init) => t.worker.fetch(new Request(input, init), t.env),
      },
    );
    return { code, out, err };
  };
}

describe("a line's provider", () => {
  test("add-line --provider vonage and provider-line set it; lines shows it; anything else is refused", async () => {
    const t = fresh({ billing: false });
    const run = cli(t);
    const added = await run(
      "add-line",
      "demo-shop",
      "+302101234567",
      "+306900000000",
      "--provider",
      "vonage",
    );
    expect(added.code).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("\ton Vonage");
    expect((await run("provider-line", "demo-shop", "twilio")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).not.toContain("Vonage");
    expect((await run("provider-line", "demo-shop", "vonage")).code).toBe(0);
    expect((await run("lines")).out.join("\n")).toContain("\ton Vonage");
    expect(
      (await run("provider-line", "demo-shop", "carrier-pigeon")).code,
    ).toBe(1);
    expect(
      (await t.admin("provider", { name: "demo-shop", provider: "pigeon" }))
        .status,
    ).toBe(400);
    expect(
      (await t.admin("add", { line: { ...demoLine, provider: "pigeon" } }))
        .status,
    ).toBe(400);
  });

  test("a directory made before providers gets the column, and its lines stay Twilio's", async () => {
    let directory!: DirectoryObject;
    const state = new FakeState(() => directory as never);
    state.storage.sql.exec(
      "CREATE TABLE lines (name TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, token_sha256 TEXT NOT NULL UNIQUE, fallback TEXT, customer TEXT, sip TEXT)",
    );
    state.storage.sql.exec(
      "INSERT INTO lines (name, number, token_sha256) VALUES ('old-line', '+302100000000', ?)",
      "a".repeat(64),
    );
    const platform = standInPlatform({
      fetch: () => Promise.resolve(new Response("{}")),
      log: () => {},
    });
    directory = new DirectoryObject(state, {} as Env, platform);
    const lines = async () =>
      (
        (await (
          await directory.fetch(
            new Request("https://directory/lines", {
              method: "POST",
              body: "{}",
            }),
          )
        ).json()) as { lines: Line[] }
      ).lines;
    expect((await lines())[0]?.provider).toBeUndefined();
    await directory.fetch(
      new Request("https://directory/provider", {
        method: "POST",
        body: JSON.stringify({ name: "old-line", provider: "vonage" }),
      }),
    );
    expect((await lines())[0]?.provider).toBe("vonage");
  });

  test("each provider's webhooks reach only its own lines", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    // Twilio's route for a Vonage line: the Greek sorry, never the call.
    expect(await t.voice(line, 1)).toContain('language="el-GR"');
    // Vonage's route for a Twilio line: the same.
    await t.admin("provider", { name: line.name, provider: "twilio" });
    const ncco = await t.answer(line, 2);
    expect(ncco).toEqual([
      expect.objectContaining({ action: "talk", language: "el-GR" }),
    ]);
  });

  test("until Vonage is set up, its routes answer 503 and lines still work", async () => {
    const t = fresh({ billing: false, configured: false });
    await t.admin("add", { line });
    expect((await t.relay("/vonage/answer", { method: "POST" })).status).toBe(
      503,
    );
    await t.connectedDesk();
  });
});

// ---- incoming calls ------------------------------------------------------------------------------

describe("Vonage's webhooks on the Workers relay", () => {
  test("an unsigned or badly signed answer webhook is refused; a signed one is answered", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    const body = {
      to: "302101234567",
      from: "306912345678",
      uuid: uuid(3),
      conversation_uuid: conversation(3),
    };
    // No Authorization at all: 503, so Vonage tries again (L2).
    expect((await t.post("/vonage/answer", body, null)).status).toBe(503);
    expect(
      (
        await t.post(
          "/vonage/answer",
          body,
          signature("{}"), // signed, but over another body
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await t.post(
          "/vonage/answer",
          body,
          signature(JSON.stringify(body), {}, { secret: "x".repeat(40) }),
        )
      ).status,
    ).toBe(403);
    for (const path of ["/vonage/event", "/vonage/dialed"])
      expect((await t.post(path, body, signature("{}"))).status).toBe(403);
    const answered = await t.post("/vonage/answer", body);
    expect(answered.status).toBe(200);
    expect(answered.headers.get("content-type")).toContain("application/json");
  });

  test("with no install connected, the call goes to the fallback from the line's own number", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    expect(await t.answer(line, 4)).toEqual([
      {
        action: "connect",
        from: "302101234567",
        endpoint: [{ type: "phone", number: "306900000000" }],
      },
    ]);
  });

  test("a number that is no line here hears the Greek sorry", async () => {
    const t = fresh({ billing: false });
    const ncco = await t.answer({ ...line, number: "+302109999999" }, 5);
    expect(ncco[0]).toMatchObject({ action: "talk", language: "el-GR" });
    expect(String(ncco[0]?.text)).toContain("Λυπούμαστε");
  });
});

describe("a Vonage call on the Workers relay", () => {
  test("is carried both ways as the install's μ-law, the media key works once, and the hand-over uses the line's fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    const desk = await t.connectedDesk();
    const ncco = await t.answer(line, 10);
    const endpoint = t.websocketOf(ncco);
    expect(endpoint?.uri).toBe(
      "wss://blackark-phone.example.workers.dev/vonage/media/demo-shop",
    );
    expect(endpoint?.["content-type"]).toBe("audio/l16;rate=8000");
    expect(endpoint?.headers.from).toBe("+306912345678");
    // Unbilled, as on Twilio: when the install lets the call go, it goes to the fallback.
    expect(ncco.at(-1)).toMatchObject({
      action: "connect",
      endpoint: [{ type: "phone", number: "306900000000" }],
    });

    // A media socket with a made-up key is closed.
    const stranger = await t.vmedia(ncco);
    stranger.send(
      JSON.stringify({
        event: "websocket:connected",
        "content-type": "audio/l16;rate=8000",
        key: "made-up",
      }),
    );
    await until(() => stranger.readyState === 3);

    const vonageSocket = await t.vmedia(ncco);
    // Audio before the key is checked goes nowhere.
    vonageSocket.send(new Uint8Array(320));
    t.connected(vonageSocket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: vonageCallId(10),
      from: "+306912345678",
      to: line.number,
    });

    // The key is single use.
    const again = await t.vmedia(ncco);
    t.connected(again, ncco);
    await until(() => again.readyState === 3);

    // Vonage → install: 20 ms of PCM becomes 160 bytes of μ-law, base64, as from Twilio.
    const pcm = new Uint8Array(320);
    pcm.set([0x84, 0x7d, 0x7c, 0x82]);
    vonageSocket.send(pcm);
    await until(() => desk.messages().some((m) => m.type === "media"));
    const heard = desk.messages().filter((m) => m.type === "media");
    expect(heard).toHaveLength(1);
    expect(heard[0]?.callId).toBe(vonageCallId(10));
    const mulaw = fromB64(String(heard[0]?.payload));
    expect(mulaw.length).toBe(160);
    expect([...mulaw.slice(0, 3)]).toEqual([0x80, 0x00, 0xff]);

    // Install → Vonage: 200 μ-law bytes are one 320-byte frame now, the rest with the next.
    desk.send(
      JSON.stringify({
        type: "media",
        callId: vonageCallId(10),
        payload: b64([0x00, ...new Array(199).fill(0xff)]),
      }),
    );
    await until(() => vonageSocket.binary.length > 0);
    expect(vonageSocket.binary.map((f) => f.length)).toEqual([320]);
    expect([...(vonageSocket.binary[0]?.slice(0, 4) ?? [])]).toEqual([
      0x84, 0x82, 0, 0,
    ]);
    // A mark flushes the rest, padded with silence, then asks Vonage to tell when it has played.
    desk.send(
      JSON.stringify({ type: "mark", callId: vonageCallId(10), name: "m1" }),
    );
    await until(() => vonageSocket.received.length > 0);
    expect(vonageSocket.binary.map((f) => f.length)).toEqual([320, 320]);
    expect(vonageSocket.messages()).toEqual([
      { action: "notify", payload: { name: "m1" } },
    ]);
    vonageSocket.send(
      JSON.stringify({ event: "websocket:notify", payload: { name: "m1" } }),
    );
    await until(() => desk.messages().some((m) => m.type === "mark"));
    expect(desk.messages().find((m) => m.type === "mark")).toEqual({
      type: "mark",
      callId: vonageCallId(10),
      name: "m1",
    });
    desk.send(JSON.stringify({ type: "clear", callId: vonageCallId(10) }));
    await until(() => vonageSocket.received.length > 1);
    expect(vonageSocket.messages().at(-1)).toEqual({ action: "clear" });
    vonageSocket.send(
      JSON.stringify({ event: "websocket:dtmf", digit: "5", duration: 260 }),
    );
    await until(() => desk.messages().some((m) => m.type === "dtmf"));
    expect(desk.messages().find((m) => m.type === "dtmf")).toEqual({
      type: "dtmf",
      callId: vonageCallId(10),
      digit: "5",
    });

    // The install asks for a hand-over; the number is the line's, not one the install sent.
    desk.send(
      JSON.stringify({
        type: "transfer",
        callId: vonageCallId(10),
        to: "+15550000000",
      }),
    );
    await until(() => t.modified().length > 0);
    // At the region the answer webhook named (M3), never following a redirect.
    expect(t.modified()[0]).toEqual({
      method: "PUT",
      redirect: "manual",
      url: `${REGION}/v1/calls/${uuid(10)}`,
      body: {
        action: "transfer",
        destination: {
          type: "ncco",
          ncco: [
            {
              action: "connect",
              from: "302101234567",
              endpoint: [{ type: "phone", number: "306900000000" }],
            },
          ],
        },
      },
    });
    expect(JSON.stringify(t.api)).not.toContain("15550000000");

    // Vonage closes the socket when the call leaves it: the install hears call.end once.
    vonageSocket.close(1000);
    await until(() => desk.messages().some((m) => m.type === "call.end"));
    await Bun.sleep(10);
    expect(desk.messages().filter((m) => m.type === "call.end").length).toBe(1);
    // Nothing reached Twilio's API.
    expect(t.twilio).toEqual([]);
  });

  test("goes on after the line's object is evicted, and the install hanging up ends it at Vonage", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    const desk = await t.connectedDesk();
    const ncco = await t.answer(line, 11);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.env.LINE.evict("demo-shop");
    socket.send(new Uint8Array(320));
    await until(() => desk.messages().some((m) => m.type === "media"));
    desk.send(JSON.stringify({ type: "hangup", callId: vonageCallId(11) }));
    await until(() => t.modified().length > 0);
    expect(t.modified()[0]).toMatchObject({
      url: `${REGION}/v1/calls/${uuid(11)}`,
      body: { action: "hangup" },
    });
  });

  test("when the install drops mid-call, the caller goes to the fallback", async () => {
    const t = fresh({ billing: false });
    await t.admin("add", { line });
    const desk = await t.connectedDesk();
    const ncco = await t.answer(line, 12);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.close(1006, "gone");
    await until(() => t.modified().length > 0);
    expect(JSON.stringify(t.modified()[0]?.body)).toContain("306900000000");
  });
});

// ---- the prepaid balance -------------------------------------------------------------------------

async function billed(options: Parameters<typeof vonageSetup>[0] = {}) {
  const t = fresh({ timing: { minuteMs: 300, marginMs: 100 }, ...options });
  await t.admin("add", { line: billedLine });
  await t.admin("bill", { name: billedLine.name, customerId: "demo-phone" });
  return t;
}
async function deskWithBalance(t: ReturnType<typeof vonageSetup>) {
  const desk = await t.connectedDesk();
  await until(() => desk.messages().some((m) => m.type === "phone.balance"));
  return desk;
}

describe("the prepaid balance on a Vonage line", () => {
  test("a balance that cannot pay a first minute: the call is ended at once, nothing connected", async () => {
    const t = await billed({ balance: 128 });
    await deskWithBalance(t);
    expect(await t.answer(billedLine, 20)).toEqual([]);
    // With no install, the first minute includes the forwarded leg (129 + 193 mobile).
    const offline = await billed({ balance: 321 });
    expect(await offline.answer(billedLine, 21)).toEqual([]);
    offline.bank.balance = 322;
    expect(await offline.answer(billedLine, 22)).toEqual([
      {
        action: "connect",
        from: "302101111111",
        // The leg reports to its own route, under a key made for this call (H1).
        eventUrl: [expect.stringMatching(DIALED_URL)],
        endpoint: [{ type: "phone", number: "306911111111" }],
      },
    ]);
  });

  test("a billed call connects only the install; its end is charged from Vonage's completed event", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const ncco = await t.answer(billedLine, 23);
    // A billed call is put through only by a transfer that first sets its minute aside.
    expect(ncco).toHaveLength(1);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    t.asked.length = 0;
    // The websocket leg's own events (another uuid) are not the call's: never charged.
    expect(
      (
        await t.post("/vonage/event", {
          status: "completed",
          uuid: uuid(523),
          conversation_uuid: conversation(23),
          direction: "outbound",
          from: "302101111111",
          to: "wss://blackark-phone.example.workers.dev/vonage/media/billed-vonage",
          duration: "75",
        })
      ).status,
    ).toBeLessThan(300);
    expect(t.asked).toEqual([]);
    expect((await t.event(billedLine, 23, "answered")).status).toBe(204);
    expect((await t.event(billedLine, 23, "completed", 75)).status).toBe(204);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: vonageCallId(23),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 129);
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.status" && m.status === "completed"),
    ).toBe(true);
  });

  test("a call passed to a person is charged per part: the forwarded leg at its number's rate, then the incoming seconds", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const ncco = await t.answer(billedLine, 24);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "transfer", callId: vonageCallId(24) }));
    await until(() => t.modified().length > 0);
    expect(t.modified()[0]?.body).toEqual({
      action: "transfer",
      destination: {
        type: "ncco",
        ncco: [
          {
            action: "connect",
            from: "302101111111",
            eventUrl: [expect.stringMatching(DIALED_URL)],
            endpoint: [{ type: "phone", number: "306911111111" }],
          },
        ],
      },
    });
    t.asked.length = 0;
    // The forwarded leg rings, answers, ends: only its end is charged.
    expect((await t.dialed(billedLine, 24, 624, "answered")).status).toBe(204);
    expect((await t.dialed(billedLine, 24, 624, "completed", 61)).status).toBe(
      204,
    );
    expect((await t.event(billedLine, 24, "completed", 75)).status).toBe(204);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: vonageCallId(24),
        parts: [{ kind: "mobile", seconds: 61 }],
      },
      {
        action: "charge",
        customerId: "demo-phone",
        callId: vonageCallId(24),
        parts: [{ kind: "incoming", seconds: 75 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 193 - 2 * 129);
  });

  test("a forwarded-leg report for a call it does not belong to charges nothing", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    await t.answer(billedLine, 25);
    t.asked.length = 0;
    // A conversation the line never answered.
    expect((await t.dialed(billedLine, 99, 699, "completed", 61)).status).toBe(
      204,
    );
    // Its own call's conversation, but to a number that is not the fallback.
    await t.post("/vonage/dialed", {
      status: "completed",
      uuid: uuid(625),
      conversation_uuid: conversation(25),
      direction: "outbound",
      from: "302101111111",
      to: "15550000000",
      duration: "61",
    });
    expect(t.asked).toEqual([]);
  });

  test("an unanswered call is not charged", async () => {
    const t = await billed({ balance: 10_000 });
    await t.answer(billedLine, 26);
    t.asked.length = 0;
    await t.event(billedLine, 26, "unanswered");
    await t.event(billedLine, 26, "completed", 0);
    expect(t.asked).toEqual([]);
  });

  test("when the next minute cannot be set aside, the caller hears the Greek sentence and the call ends", async () => {
    // 300 pays two minutes at 129 (258), not a third.
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    const ncco = await t.answer(billedLine, 27);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await Bun.sleep(250);
    expect(t.modified()).toEqual([]);
    expect(await t.answer(billedLine, 28)).toEqual([]);
    await until(() => t.modified().length > 0);
    expect(t.modified()[0]).toEqual({
      method: "PUT",
      redirect: "manual",
      url: `${REGION}/v1/calls/${uuid(27)}`,
      body: {
        action: "transfer",
        destination: {
          type: "ncco",
          ncco: [
            {
              action: "talk",
              text: "Ο διαθέσιμος χρόνος της γραμμής τελείωσε. Παρακαλούμε καλέστε ξανά αργότερα.",
              language: "el-GR",
            },
          ],
        },
      },
    });
    expect(
      desk
        .messages()
        .some((m) => m.type === "call.ending" && m.callId === vonageCallId(27)),
    ).toBe(true);
    await Bun.sleep(400);
    expect(t.modified().length).toBe(1);
  });

  test("blackark.uk down: ONE call on the last balance known, then nothing connected", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    t.bank.reachable = false;
    expect(t.websocketOf(await t.answer(billedLine, 30))).not.toBeNull();
    expect(await t.answer(billedLine, 31)).toEqual([]);
  });
});

// ---- outgoing calls ------------------------------------------------------------------------------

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

describe("outgoing calls through Vonage (v0.1.72)", () => {
  test("placed from the line's own number through Vonage's API, streamed to the install, charged at the landline rate", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    t.asked.length = 0;
    dial(desk, "request-0001", "+302107654321");
    const result = await dialResult(desk, "request-0001");
    expect(result).toMatchObject({ ok: true, callId: vonageCallId(900) });
    expect(t.asked).toEqual([{ action: "balance", customerId: "demo-phone" }]);
    const [request] = t.created();
    expect(request?.body).toMatchObject({
      to: [{ type: "phone", number: "302107654321" }],
      from: { type: "phone", number: "302101111111" },
      event_url: [`${base}/vonage/event`],
      event_method: "POST",
      ringing_timer: 30,
      length_timer: 900,
    });
    const ncco = request?.body.ncco as Record<string, unknown>[];
    expect(ncco).toHaveLength(1);
    expect(t.websocketOf(ncco)?.headers.direction).toBe("outgoing");
    expect(t.twilio).toEqual([]);
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    expect(desk.messages().find((m) => m.type === "call.start")).toEqual({
      type: "call.start",
      callId: vonageCallId(900),
      direction: "outgoing",
      requestId: "request-0001",
      from: billedLine.number,
    });
    t.asked.length = 0;
    await t.outgoingEvent(billedLine, 900, "completed", 61);
    expect(t.asked).toEqual([
      {
        action: "charge",
        customerId: "demo-phone",
        callId: vonageCallId(900),
        parts: [{ kind: "landline", seconds: 61 }],
      },
    ]);
    expect(t.bank.balance).toBe(10_000 - 2 * 140);
  });

  test("refusals: a number not allowed, the balance, a line not billed, blackark.uk down, the same request twice", async () => {
    const t = await billed({ balance: 139 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0002", "+30901234567");
    expect(await dialResult(desk, "request-0002")).toMatchObject({
      ok: false,
      reason: "number",
    });
    dial(desk, "request-0003", "+302107654321");
    expect(await dialResult(desk, "request-0003")).toMatchObject({
      ok: false,
      reason: "balance",
    });
    t.bank.balance = 10_000;
    t.bank.reachable = false;
    dial(desk, "request-0004", "+302107654321");
    expect(await dialResult(desk, "request-0004")).toMatchObject({
      ok: false,
      reason: "unreachable",
    });
    t.bank.reachable = true;
    dial(desk, "request-0005", "+306912345678");
    expect(await dialResult(desk, "request-0005")).toMatchObject({ ok: true });
    dial(desk, "request-0005", "+306912345678");
    await until(
      () =>
        desk
          .messages()
          .filter(
            (m) => m.type === "dial.result" && m.requestId === "request-0005",
          ).length === 2,
    );
    expect(
      desk
        .messages()
        .filter(
          (m) => m.type === "dial.result" && m.requestId === "request-0005",
        )[1],
    ).toMatchObject({ ok: false, reason: "failed" });
    expect(t.created()).toHaveLength(1);

    const unbilled = fresh({ billing: false });
    await unbilled.admin("add", { line });
    const other = await unbilled.connectedDesk();
    dial(other, "request-0006", "+302107654321");
    expect(await dialResult(other, "request-0006")).toMatchObject({
      ok: false,
      reason: "not-billed",
    });
    expect(unbilled.created()).toEqual([]);
  });

  test("a call Vonage does not place gives back what was set aside", async () => {
    // 300 pays two landline minutes; a refused call must not keep one.
    const t = await billed({ balance: 300 });
    const desk = await deskWithBalance(t);
    const key = t.env.VONAGE_PRIVATE_KEY;
    t.env.VONAGE_PRIVATE_KEY = "not a key";
    dial(desk, "request-0007", "+302107654321");
    expect(await dialResult(desk, "request-0007")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(t.created()).toEqual([]);
    t.env.VONAGE_PRIVATE_KEY = key;
    dial(desk, "request-0010", "+302107654321");
    dial(desk, "request-0011", "+302107654321");
    expect(await dialResult(desk, "request-0010")).toMatchObject({ ok: true });
    expect(await dialResult(desk, "request-0011")).toMatchObject({ ok: true });
  });

  test("an outgoing call is never put through to the fallback: it is hung up; and it ends when its next minute cannot be paid", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0008", "+302107654321");
    await dialResult(desk, "request-0008");
    const ncco = t.created()[0]?.body.ncco as Record<string, unknown>[];
    const socket = await t.vmedia(ncco);
    t.connected(socket, ncco);
    await until(() => desk.messages().some((m) => m.type === "call.start"));
    desk.send(JSON.stringify({ type: "transfer", callId: vonageCallId(900) }));
    await until(() => t.modified().length > 0);
    expect(t.modified()[0]?.body).toEqual({ action: "hangup" });

    const poor = await billed({ balance: 300 });
    const poorDesk = await deskWithBalance(poor);
    dial(poorDesk, "request-0009", "+302107654321");
    await dialResult(poorDesk, "request-0009");
    await until(() => poor.modified().length > 0, 2000);
    expect(poor.modified()[0]?.body).toMatchObject({
      action: "transfer",
      destination: {
        ncco: [
          { action: "talk", text: "Η κλήση τελειώνει τώρα. Ευχαριστούμε." },
        ],
      },
    });
  });
});

// ---- the Security Engineer's findings on Vonage (#109) -------------------------------------------

/** A billed call n the install has answered: its desk and Vonage's media socket. */
async function liveCall(t: ReturnType<typeof vonageSetup>, n: number) {
  const desk = await deskWithBalance(t);
  const ncco = await t.answer(billedLine, n);
  const socket = await t.vmedia(ncco);
  t.connected(socket, ncco);
  await until(() =>
    desk
      .messages()
      .some((m) => m.type === "call.start" && m.callId === vonageCallId(n)),
  );
  return { desk, ncco, socket };
}
const charges = (t: ReturnType<typeof vonageSetup>) =>
  t.asked.filter((asked) => asked.action === "charge");

describe("H1: a leg forwarded mid-call is charged, whatever conversation Vonage moves it to", () => {
  for (const order of ["now", "held"] as const)
    test(`the forwarded leg reports a new conversation and is charged exactly once (transfer event ${order === "now" ? "first" : "after the leg's events"})`, async () => {
      const t = await billed({ balance: 10_000, transferEvents: order });
      const { desk } = await liveCall(t, 40);
      desk.send(JSON.stringify({ type: "transfer", callId: vonageCallId(40) }));
      await until(() => t.modified().length > 0);
      await Bun.sleep(20);
      // As Vonage documents: the transferred leg is now in another conversation.
      const moved = t.conversations.get(uuid(40));
      expect(moved).toBeDefined();
      expect(moved).not.toBe(conversation(40));
      t.asked.length = 0;
      expect((await t.dialed(billedLine, 40, 640, "started")).status).toBe(204);
      expect((await t.dialed(billedLine, 40, 640, "answered")).status).toBe(
        204,
      );
      expect(
        (await t.dialed(billedLine, 40, 640, "completed", 61)).status,
      ).toBe(204);
      // Vonage may report the end again: it is charged once.
      await t.dialed(billedLine, 40, 640, "completed", 61);
      await t.sendTransfers();
      expect((await t.event(billedLine, 40, "completed", 75)).status).toBe(204);
      expect(charges(t)).toEqual([
        {
          action: "charge",
          customerId: "demo-phone",
          callId: vonageCallId(40),
          parts: [{ kind: "mobile", seconds: 61 }],
        },
        {
          action: "charge",
          customerId: "demo-phone",
          callId: vonageCallId(40),
          parts: [{ kind: "incoming", seconds: 75 }],
        },
      ]);
    });
});

describe("M1: a call admit refused is never charged", () => {
  test("'completed' with a duration of 1 after a refusal charges nothing", async () => {
    const t = await billed({ balance: 128 });
    await deskWithBalance(t);
    expect(await t.answer(billedLine, 41)).toEqual([]);
    t.asked.length = 0;
    expect((await t.event(billedLine, 41, "answered")).status).toBe(204);
    expect((await t.event(billedLine, 41, "completed", 1)).status).toBe(204);
    expect(charges(t)).toEqual([]);
    expect(t.bank.balance).toBe(128);
  });
});

describe("M2: a call Vonage has taken away from the install, and every leg at the end", () => {
  test("after Vonage accepts a transfer or a hang-up, the relay closes the media socket and the install hears call.end once", async () => {
    const t = await billed({ balance: 10_000 });
    const { desk, socket } = await liveCall(t, 42);
    desk.send(JSON.stringify({ type: "transfer", callId: vonageCallId(42) }));
    await until(() => socket.readyState === 3);
    await until(() => desk.messages().some((m) => m.type === "call.end"));
    await Bun.sleep(20);
    expect(
      desk
        .messages()
        .filter((m) => m.type === "call.end" && m.callId === vonageCallId(42)),
    ).toHaveLength(1);

    const { desk: desk2, socket: socket2 } = await liveCall(t, 43);
    desk2.send(JSON.stringify({ type: "hangup", callId: vonageCallId(43) }));
    await until(() => socket2.readyState === 3);
    await until(() =>
      desk2
        .messages()
        .some((m) => m.type === "call.end" && m.callId === vonageCallId(43)),
    );
  });

  test("time-up on a forwarded call ends the caller's leg and hangs up the forwarded leg too", async () => {
    // 500 pays the first minute (129) and the forwarded leg's (193), not a second minute of both.
    const t = await billed({ balance: 500 });
    const { desk } = await liveCall(t, 44);
    desk.send(JSON.stringify({ type: "transfer", callId: vonageCallId(44) }));
    await until(() => t.modified().length > 0);
    await t.dialed(billedLine, 44, 644, "started");
    await t.dialed(billedLine, 44, 644, "answered");
    await until(() => t.modified().length >= 3, 2000);
    const changes = t.modified().map((r) => ({ url: r.url, body: r.body }));
    expect(changes).toContainEqual({
      url: `${REGION}/v1/calls/${uuid(44)}`,
      body: {
        action: "transfer",
        destination: {
          type: "ncco",
          ncco: [
            {
              action: "talk",
              text: "Ο διαθέσιμος χρόνος της γραμμής τελείωσε. Παρακαλούμε καλέστε ξανά αργότερα.",
              language: "el-GR",
            },
          ],
        },
      },
    });
    expect(changes).toContainEqual({
      url: `${REGION}/v1/calls/${uuid(644)}`,
      body: { action: "hangup" },
    });
  });
});

describe("M3: Vonage's region, and the longest a media socket may run", () => {
  test("a call is changed at the region its answer webhook named, only if that is Vonage's; never anywhere else", async () => {
    const t = await billed({ balance: 10_000 });
    const { desk } = await liveCall(t, 45);
    desk.send(JSON.stringify({ type: "hangup", callId: vonageCallId(45) }));
    await until(() => t.modified().length > 0);
    expect(t.modified()[0]?.url).toBe(`${REGION}/v1/calls/${uuid(45)}`);

    let n = 46;
    for (const region of [
      "https://evil.example.com",
      "https://api-eu-1.vonage.com.evil.example",
      "http://api-eu-1.vonage.com",
      "https://api-eu-1.vonage.com/v1",
      "https://user@api-eu-1.vonage.com",
    ]) {
      const desk2 = await deskWithBalance(t);
      const ncco = await t.answer(billedLine, n, "306912345678", {
        region_url: region,
      });
      const socket = await t.vmedia(ncco);
      t.connected(socket, ncco);
      await until(() =>
        desk2
          .messages()
          .some((m) => m.type === "call.start" && m.callId === vonageCallId(n)),
      );
      const before = t.modified().length;
      desk2.send(JSON.stringify({ type: "hangup", callId: vonageCallId(n) }));
      await until(() => t.modified().length > before);
      expect(t.modified().at(-1)?.url).toBe(
        `https://api.nexmo.com/v1/calls/${uuid(n)}`,
      );
      n++;
    }
    expect(t.elsewhere).toEqual([]);
  });

  test("the websocket connect has a limit no longer than the relay's longest call (an outgoing one's: its own)", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const incoming = (await t.answer(billedLine, 52)).find(
      (a) => a.action === "connect",
    );
    expect(incoming?.limit).toBe(Math.min(7200, MAX_CALL_MS / 1000));
    dial(desk, "request-0050", "+302107654321");
    await dialResult(desk, "request-0050");
    const placed = (t.created()[0]?.body.ncco ?? []) as Record<
      string,
      unknown
    >[];
    const outgoing = placed.find((a) => a.action === "connect");
    expect(outgoing?.limit).toBe(OUT_MAX_SECONDS);
  });
});

describe("L1, L2: Vonage's webhook tokens", () => {
  test("a token seen before is refused", async () => {
    const t = await billed({ balance: 10_000 });
    await deskWithBalance(t);
    const answer = {
      to: "302101111111",
      from: "306912345678",
      uuid: uuid(53),
      conversation_uuid: conversation(53),
    };
    const auth = signature(JSON.stringify(answer));
    expect((await t.post("/vonage/answer", answer, auth)).status).toBe(200);
    expect((await t.post("/vonage/answer", answer, auth)).status).toBe(403);
    const event = {
      status: "completed",
      uuid: uuid(53),
      conversation_uuid: conversation(53),
      direction: "inbound",
      from: "306912345678",
      to: "302101111111",
      duration: "5",
    };
    const eventAuth = signature(JSON.stringify(event));
    t.asked.length = 0;
    expect((await t.post("/vonage/event", event, eventAuth)).status).toBe(204);
    expect((await t.post("/vonage/event", event, eventAuth)).status).toBe(403);
    expect(charges(t)).toHaveLength(1);
  });

  test("a webhook whose handling fails lets Vonage's retry of the same token through, and charges once", async () => {
    const t = await billed({ balance: 10_000 });
    const desk = await deskWithBalance(t);
    const answer = {
      to: "302101111111",
      from: "306912345678",
      uuid: uuid(54),
      conversation_uuid: conversation(54),
    };
    expect(
      (
        await t.post(
          "/vonage/answer",
          answer,
          signature(JSON.stringify(answer)),
        )
      ).status,
    ).toBe(200);
    // The install's socket fails once, as the relay tells it the call ended.
    const server = desk.peer;
    const send = server.send.bind(server);
    let failures = 1;
    server.send = (data) => {
      if (failures-- > 0) throw new Error("socket gone");
      send(data);
    };
    const event = {
      status: "completed",
      uuid: uuid(54),
      conversation_uuid: conversation(54),
      direction: "inbound",
      from: "306912345678",
      to: "302101111111",
      duration: "5",
    };
    const auth = signature(JSON.stringify(event));
    t.asked.length = 0;
    const failed = await t
      .post("/vonage/event", event, auth)
      .then((r) => r.status)
      .catch(() => 500);
    expect(failed).not.toBe(204);
    expect((await t.post("/vonage/event", event, auth)).status).toBe(204);
    expect(charges(t)).toHaveLength(1);
  });

  test("no Authorization header: 503, so Vonage tries again; one that is present but wrong: 403", async () => {
    const t = await billed({ balance: 10_000 });
    const body = {
      to: "302101111111",
      from: "306912345678",
      uuid: uuid(54),
      conversation_uuid: conversation(54),
    };
    for (const path of ["/vonage/answer", "/vonage/event", "/vonage/dialed"]) {
      expect((await t.post(path, body, null)).status).toBe(503);
      expect((await t.post(path, body, "Bearer x.y.z")).status).toBe(403);
      expect((await t.post(path, body, signature("{}"))).status).toBe(403);
    }
  });
});

describe("L5: an outgoing call that ends before the relay has stored it", () => {
  test("its early end frees its place and its first minute once the call is stored", async () => {
    // 300 pays two landline minutes (140 each): the failed call must hold neither a minute nor a place.
    let t: ReturnType<typeof vonageSetup> | null = null;
    let failNext = true;
    t = await billed({
      balance: 300,
      onCreate: async (callUuid) => {
        if (!failNext || !t) return;
        failNext = false;
        await t.post("/vonage/event", {
          status: "failed",
          uuid: callUuid,
          conversation_uuid: conversation(900),
          direction: "outbound",
          from: "302101111111",
          to: "302107654321",
        });
      },
    });
    const desk = await deskWithBalance(t);
    dial(desk, "request-0060", "+302107654321");
    expect(await dialResult(desk, "request-0060")).toMatchObject({ ok: true });
    await until(() =>
      desk
        .messages()
        .some(
          (m) =>
            m.type === "call.status" &&
            m.callId === vonageCallId(900) &&
            m.status === "failed",
        ),
    );
    dial(desk, "request-0061", "+302107654321");
    expect(await dialResult(desk, "request-0061")).toMatchObject({ ok: true });
    dial(desk, "request-0062", "+302107654321");
    expect(await dialResult(desk, "request-0062")).toMatchObject({ ok: true });
  });
});

describe("L6 and hardening: the relay's own calls to Vonage", () => {
  test("the application JWT may reach only /v1/calls/**", async () => {
    const jwt = await vonageAppJwt(vonage.applicationId, keys.privateKey);
    expect(checkAppJwt(`Bearer ${jwt}`)?.acl).toEqual({
      paths: { "/v1/calls/**": {} },
    });
  });

  test("every call to Vonage's API is sent with redirect manual, and a redirect is a failure", async () => {
    const t = await billed({ balance: 10_000 });
    const { desk, socket } = await liveCall(t, 55);
    t.answers.push(
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example/v1/calls" },
      }),
    );
    desk.send(JSON.stringify({ type: "hangup", callId: vonageCallId(55) }));
    await until(() => t.modified().length > 0);
    await Bun.sleep(20);
    // Not taken: the call is still the install's.
    expect(socket.readyState).toBe(1);
    t.answers.push(
      new Response("{}", {
        status: 307,
        headers: { location: "https://elsewhere.example/v1/calls" },
      }),
    );
    dial(desk, "request-0070", "+302107654321");
    expect(await dialResult(desk, "request-0070")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(t.api.length).toBeGreaterThan(1);
    for (const request of t.api) expect(request.redirect).toBe("manual");
    expect(t.elsewhere).toEqual([]);
  });
});
