/**
 * A line at SignalWire on the Workers relay (#109, Amgad 16 Dec 2026: ArkAgent Phone is not tied to
 * Twilio). SignalWire's Compatibility API (cXML) is Twilio's contract with its own key, its own
 * account id and its own address; these tests hold the SignalWire line to the same rules as a Twilio
 * one, over the stand-ins in `harness.ts`. Nothing leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Line } from "../core";
import {
  accountSid,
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
});

export type { FakeSocket };
