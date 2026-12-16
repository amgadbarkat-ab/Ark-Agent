/**
 * Every provider together on the Workers relay (#109): a line takes a call only on its own provider's
 * routes. With all five set up at once, a line of each provider is called on every provider's route,
 * with that route's own valid signature: on its own route it is put through (here, to its fallback,
 * as no install is connected); on any other route the caller hears the Greek sorry (Plivo, with no
 * recordings set, rejects it unanswered), and the line never sees the call.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { isProvider, type Line, PROVIDERS } from "../core";
import {
  base,
  caller,
  demoLine,
  plivoUuid,
  signalwire,
  swCallId,
  until,
} from "./harness";
import { plivoSigned } from "./plivo-harness";
import { ccid, telnyxSetup } from "./telnyx-harness";
import { keys, signature, uuid, vonage } from "./vonage-harness";

type Provider = (typeof PROVIDERS)[number];

const line: Line = {
  ...demoLine,
  name: "any-shop",
  number: "+302102222222",
  fallback: "+306922222222",
};
const digits = (number: string) => number.replace(/^\+/, "");

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
});

/** One relay with Twilio, SignalWire, Telnyx, Plivo and Vonage all set up. */
async function allProviders() {
  const t = await telnyxSetup({
    billing: false,
    signalwire: true,
    plivo: true,
    env: {
      VONAGE_API_KEY: vonage.apiKey,
      VONAGE_APPLICATION_ID: vonage.applicationId,
      VONAGE_SIGNATURE_SECRET: vonage.signatureSecret,
      VONAGE_PRIVATE_KEY: keys.privateKey,
    },
  });
  stop = t.stop;
  return t;
}

type Relay = Awaited<ReturnType<typeof allProviders>>;

/** What the caller gets when call n to the line comes in on a provider's route, signed by it. */
const callOn: Record<
  Provider,
  (t: Relay, n: number) => Promise<{ put: boolean; sorry: boolean }>
> = {
  async twilio(t, n) {
    const twiml = await t.voice(line, n);
    return {
      put: twiml.includes(`<Dial>${line.fallback}</Dial>`),
      sorry: twiml.includes('language="el-GR"') && !twiml.includes("<Dial"),
    };
  },
  async signalwire(t, n) {
    const params = {
      AccountSid: signalwire.projectId,
      CallSid: swCallId(n),
      From: caller,
      To: line.number,
      Direction: "inbound",
      CallStatus: "ringing",
    };
    const data =
      `${base}/signalwire/voice` +
      Object.keys(params)
        .sort()
        .map((name) => name + params[name as keyof typeof params])
        .join("");
    const response = await t.relay("/signalwire/voice", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-signalwire-signature": createHmac("sha1", signalwire.signingKey)
          .update(data)
          .digest("base64"),
      },
      body: new URLSearchParams(params).toString(),
    });
    const cxml = await response.text();
    return {
      put: cxml.includes(`<Dial>${line.fallback}</Dial>`),
      sorry: cxml.includes('language="el-GR"') && !cxml.includes("<Dial"),
    };
  },
  async telnyx(t, n) {
    expect((await t.incoming(n, line.number)).status).toBe(200);
    await t.pickUp(ccid(n));
    // After the answer, the relay's next command: the transfer, or the sorry.
    await until(() => t.commands(ccid(n)).length >= 2).catch(() => {});
    const commands = t.commands(ccid(n));
    const spoken = t.api.find(
      (entry) => entry.call === ccid(n) && entry.action === "speak",
    );
    return {
      put:
        JSON.stringify(commands) === JSON.stringify(["answer", "transfer"]) &&
        t.api.some(
          (entry) =>
            entry.call === ccid(n) &&
            entry.action === "transfer" &&
            entry.body.to === line.fallback,
        ),
      sorry:
        JSON.stringify(commands) === JSON.stringify(["answer", "speak"]) &&
        String(spoken?.body.payload).includes("Λυπούμαστε"),
    };
  },
  async plivo(t, n) {
    const params = {
      CallUUID: plivoUuid(n),
      From: digits(caller),
      To: digits(line.number),
      Direction: "inbound",
      CallStatus: "ringing",
      Event: "StartApp",
    };
    const nonce = `providers-${n}`;
    const response = await t.relay("/plivo/answer", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-plivo-signature-v3-nonce": nonce,
        "x-plivo-signature-v3": plivoSigned(
          `${base}/plivo/answer`,
          params,
          nonce,
        ),
      },
      body: new URLSearchParams(params).toString(),
    });
    const xml = await response.text();
    return {
      put: xml.includes(`<Dial><Number>${line.fallback}</Number></Dial>`),
      sorry:
        xml.includes('<Hangup reason="rejected"/>') && !xml.includes("<Dial"),
    };
  },
  async vonage(t, n) {
    const body = JSON.stringify({
      to: digits(line.number),
      from: digits(caller),
      uuid: uuid(n),
      conversation_uuid: `CON-${uuid(n)}`,
    });
    const response = await t.relay("/vonage/answer", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: signature(body),
      },
      body,
    });
    const ncco = (await response.json()) as Record<string, unknown>[];
    const text = JSON.stringify(ncco);
    return {
      put:
        ncco.some((step) => step.action === "connect") &&
        text.includes(digits(line.fallback ?? "")),
      sorry:
        ncco.length === 1 &&
        ncco[0]?.action === "talk" &&
        ncco[0]?.language === "el-GR" &&
        String(ncco[0]?.text).includes("Λυπούμαστε"),
    };
  },
};

describe("five providers on one relay", () => {
  test("the list of providers is the one the directory and the CLI check", () => {
    expect<string[]>([...PROVIDERS].sort()).toEqual([
      "plivo",
      "signalwire",
      "telnyx",
      "twilio",
      "vonage",
    ]);
    expect(Object.keys(callOn).sort()).toEqual([...PROVIDERS].sort());
    expect(isProvider("pigeon")).toBe(false);
  });

  for (const owner of PROVIDERS)
    test(`a ${owner} line is put through on ${owner}'s route and refused on every other`, async () => {
      const t = await allProviders();
      expect((await t.admin("add", { line })).status).toBe(200);
      expect(
        (await t.admin("provider", { name: line.name, provider: owner }))
          .status,
      ).toBe(200);
      let n = 100;
      for (const route of PROVIDERS) {
        const heard = await callOn[route](t, n++);
        if (route === owner)
          expect({ route, ...heard }).toEqual({
            route,
            put: true,
            sorry: false,
          });
        else
          expect({ route, ...heard }).toEqual({
            route,
            put: false,
            sorry: true,
          });
      }
    });
});
