/**
 * The logic both relays share (`core.ts`): the WebCrypto checks the Workers relay uses, compared with
 * Node's crypto (a different implementation), and the TwiML and messages both relays write.
 */
import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import {
  billingHeaders,
  hmacSha1Base64,
  lineNumberFromAddress,
  parseBalanceView,
  sameText,
  sha256HexWeb,
  signatureBase,
  sipAddressOf,
  twilioBasicAuth,
} from "./core";

describe("the shared relay core", () => {
  test("Twilio's signature by WebCrypto equals Node's HMAC-SHA1 over the URL and sorted fields", async () => {
    const url = "https://blackark-phone.blackark.workers.dev/twilio/voice";
    const params = { To: "+302101234567", CallSid: "CA1", AccountSid: "AC1" };
    const node = createHmac("sha1", "token")
      .update(`${url}AccountSidAC1CallSidCA1To+302101234567`)
      .digest("base64");
    expect(signatureBase(url, params)).toBe(
      `${url}AccountSidAC1CallSidCA1To+302101234567`,
    );
    expect(await hmacSha1Base64("token", signatureBase(url, params))).toBe(
      node,
    );
  });

  test("SHA-256 and the billing HMAC by WebCrypto equal Node's", async () => {
    expect(await sha256HexWeb("line-token")).toBe(
      createHash("sha256").update("line-token").digest("hex"),
    );
    const headers = await billingHeaders("secret", '{"a":1}', 1700000000);
    expect(headers["x-ark-time"]).toBe("1700000000");
    expect(headers["x-ark-signature"]).toBe(
      createHmac("sha256", "secret").update('1700000000.{"a":1}').digest("hex"),
    );
  });

  test("the Twilio API's basic auth, without Buffer", () => {
    expect(twilioBasicAuth("AC1", "tok")).toBe(
      `Basic ${Buffer.from("AC1:tok").toString("base64")}`,
    );
  });

  test("text compared in full, never equal by prefix", () => {
    expect(sameText("abc", "abc")).toBe(true);
    expect(sameText("abc", "abd")).toBe(false);
    expect(sameText("abc", "abcd")).toBe(false);
  });

  test("a balance answer is taken only when it has every field and whole positive rates", () => {
    const good = {
      customerId: "demo",
      balanceMils: 100,
      state: "low",
      minutesLeftAtLeast: 0,
      topUpUrl: "https://x",
      rates: { incoming: 129, landline: 140, mobile: 193 },
    };
    expect(parseBalanceView(good)).toEqual(good as never);
    expect(parseBalanceView({ ...good, state: "rich" })).toBeNull();
    expect(
      parseBalanceView({ ...good, rates: { ...good.rates, mobile: 0 } }),
    ).toBeNull();
    expect(parseBalanceView(null)).toBeNull();
  });
});

/**
 * A Greek number at a SIP provider (Zadarma, Yuboto, didlogic, DIDWW, a telco's SIP trunk, a
 * customer's own phone system) sends its calls to a Twilio SIP Domain, and Twilio puts the SIP
 * address in `To` rather than a phone number (COO for Amgad, 16 Dec 2026, #109).
 */
describe("the line a call is for, from a phone number or a SIP address", () => {
  test("a phone number is taken as it is", () => {
    expect(lineNumberFromAddress("+302101234567")).toBe("+302101234567");
  });

  test("a SIP address gives the number in it", () => {
    for (const address of [
      "sip:+302101234567@blackark.sip.twilio.com",
      "sips:+302101234567@blackark.sip.twilio.com;transport=tls",
      "sip:%2B302101234567@blackark.sip.twilio.com",
      "<sip:+302101234567@blackark.sip.twilio.com>",
      "sip:302101234567@blackark.sip.twilio.com",
      "sip:00302101234567@blackark.sip.twilio.com",
      "sip:2101234567@blackark.sip.twilio.com",
      "sip:6912345678@blackark.sip.twilio.com".replace(
        "6912345678",
        "2101234567",
      ),
    ]) {
      expect(lineNumberFromAddress(address)).toBe("+302101234567");
    }
    expect(lineNumberFromAddress("sip:6912345678@x.sip.twilio.com")).toBe(
      "+306912345678",
    );
  });

  test("a SIP address with no number in it names no line", () => {
    for (const address of [
      "sip:reception@blackark.sip.twilio.com",
      "sip:@blackark.sip.twilio.com",
      "sip:123@blackark.sip.twilio.com",
      "",
    ]) {
      expect(lineNumberFromAddress(address)).toBe("");
    }
  });
});

describe("the SIP address a line is bound to (PR 250)", () => {
  test("read without scheme, brackets, parameters or port, in lower case", () => {
    for (const address of [
      "sip:l0123456789abcdef01234567@blackark.sip.twilio.com",
      "<sips:L0123456789ABCDEF01234567@Blackark.sip.twilio.com:5061;transport=tls>",
      "sip:l0123456789abcdef01234567@blackark.sip.twilio.com:5060",
    ]) {
      expect(sipAddressOf(address)).toBe(
        "l0123456789abcdef01234567@blackark.sip.twilio.com",
      );
    }
    expect(sipAddressOf("+302101234567")).toBe("");
    expect(sipAddressOf("sip:+302101234567@blackark.sip.twilio.com")).toBe("");
  });
});
