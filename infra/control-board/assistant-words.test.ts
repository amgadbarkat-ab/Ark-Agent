import { describe, expect, test } from "bun:test";
import { onlyOurLinks, shownWords } from "./assistant-words";

/** Made-up details only. */
const ID = "kafeneio-papadopoulos";
const same = (text: string) => [text, text] as const;

/**
 * How much more work one text of 16,000 characters is than sixteen of 1,000: about 1 when the work grows
 * with the length, 16 and more when it grows with its square. It counts the processor time that this
 * process used, not the time that passed, so other work on the machine does not matter.
 */
function growth(work: (text: string) => unknown, bit: string): number {
  const used = (size: number) => {
    const text = bit.repeat(size / bit.length);
    const before = process.cpuUsage();
    for (let done = 0; done < 16_000; done += size) work(text);
    const { user, system } = process.cpuUsage(before);
    return user + system;
  };
  let [short, long] = [Infinity, Infinity];
  for (let turn = 0; turn < 6; turn++) {
    short = Math.min(short, used(1000));
    long = Math.min(long, used(16_000));
  }
  // Under a tenth of a millisecond there is nothing to compare.
  return long / Math.max(short, 100);
}

test("the measure tells work that grows with the square from work that does not", () => {
  expect(growth((text) => /(?:a )+z/.test(text), "a ")).toBeGreaterThan(10);
  expect(growth((text) => /a z/.test(text), "a ")).toBeLessThan(6);
}, 60_000);

describe("what the support assistant sees of a text", () => {
  test.each([
    // The customer id, tagged or not.
    ["Help [customer:kafeneio-papadopoulos]", "Help [customer]"],
    ["[Customer: someone-else ] hi", "[customer] hi"],
    ["I am Kafeneio-Papadopoulos.", "I am [customer]."],
    ["my-kafeneio-papadopoulos-2", "my-kafeneio-papadopoulos-2"],
    // Addresses, also written so that they do not look like one.
    ["bob@shop.example", "[email]"],
    ["support@blackark.uk", "[email]"],
    ["write bob (at) shop.example now", "write [email] now"],
    ["write bob[at]shop[dot]example now", "write [email] now"],
    ["write bob @ shop.example now", "write [email] now"],
    ["write bob@ shop . example now", "write [email] now"],
    ["write bob at shop dot example now", "write [email] now"],
    ["write bob%40shop.example now", "write [email] now"],
    ["write bob&#64;shop.example now", "write [email] now"],
    ["write bob\uff20shop.example now", "write [email] now"],
    ["write b\u200bob@\u200bshop.example now", "write [email] now"],
    ["write to bob at shop.gr now", "write to [email] now"],
    ["maria.p at mail.shop.gr", "[email]"],
    ["μαρία στο gmail.com", "[email]"],
    ["μαρία.π στο μαγαζί.gr", "[email]"],
    ["γράψτε μαρία (στο) μαγαζί.gr τώρα", "γράψτε [email] τώρα"],
    // Keys and passwords, by the masking that "Train your agents" uses.
    ["my password is hunter2", "my password is [key]"],
    ["Ο κωδικός μου είναι Abc123", "Ο κωδικός μου είναι [key]"],
    ["use sk-ant-api03-abcdefghijk now", "use [key] now"],
    [`code ARK1-${"a".repeat(20)} ok`, "code [key] ok"],
    ["call +30 210 123 4567", "call [phone]"],
    [
      "https://mail.example/?u=bob%40shop.example",
      "https://mail.example/[link]",
    ],
    // What an answer needs stays.
    same("Case #12: it stops at 10:30 on 12/03/2026 with error 0x80070005."),
    same("ArkAgent 0.1.80 on Windows 11 costs €1,250.00, look at it. Not now"),
    same("I look at shop windows. Example"),
    same("I look at shop.gr and it is slow"),
    same("Your page at shop.gr is slow"),
    same("μπαίνω στο shop.gr και αργεί"),
    same("it stops at setup.exe"),
    same("we open at 10.30 and close at 18.00"),
  ])("%s", (text, seen) => {
    expect(shownWords(text, ID)).toBe(seen);
  });

  test("the words that stand for no customer are not covered", () => {
    expect(shownWords("The sender is unmatched", "unmatched")).toBe(
      "The sender is unmatched",
    );
  });

  test("the work grows with the length of the text, not with its square", () => {
    for (const bit of [
      "a ",
      "a.",
      "a@",
      "a at ",
      "a (at) a dot ",
      "%40",
      "a%",
    ]) {
      expect([bit, growth((text) => shownWords(text, ID), bit) < 8]).toEqual([
        bit,
        true,
      ]);
    }
  }, 60_000);
});

describe("what a reply of the assistant may link to", () => {
  test.each([
    "Open Settings, then Accounts. Press Connect, e.g. for Gmail.",
    "See https://blackark.uk/help/start?lang=el#top.",
    "See blackark.uk, www.blackark.uk and (https://blackark.uk/).",
    "Write to support@blackark.uk.",
    "Update to v0.1.80, start ArkAgent.exe and send us log.txt",
    "In C:\\Users\\you\\ArkAgent, at 10:30, on 24.12.2026, 1.250,00",
    "Ανοίξτε τις Ρυθμίσεις κ.λπ. π.χ. στις 10:30 μ.μ.",
    "Node.js is not needed. Address: 192.168.1.20",
    "Open the file: log.txt. Tel: see Settings. SMS: off. Profile:x",
    "The red dot comes back. Click the dot in the corner. Slack: not connected.",
    "In C:\\\\Users\\\\you, and//or on 24/12/2026 // later",
    "Call us on 210 123 4567.",
  ])("fine: %s", (text) => {
    expect(onlyOurLinks(text)).toBe(true);
  });

  test.each([
    "https://evil.example/x",
    "HTTPS://EVIL.EXAMPLE",
    "http:evil",
    "https:\\\\evil",
    "see evil.com",
    "see evil.com/x",
    "www.evil",
    "shop.gr",
    "κατάστημα.ελ",
    "https://blackark.uk.evil.com/",
    "https://blackark.uk@evil.com/",
    "https://evil.com/blackark.uk",
    "https://evilblackark.uk/",
    "https://evil-blackark.uk/",
    "https://blackark.uk:8443/",
    "https://blackark.uk/?to=https://evil.com",
    "https://192.168.1.20/x",
    "https://localhost/x",
    "ftp://blackark.uk/x",
    "evil[.]com",
    "evil(dot)com",
    "evil\uff0ecom",
    "evil\u3002com",
    "https\uff1a//evil",
    "bob@shop.example",
    "bob@localhost",
    "support@blackark.uk.evil.com",
    "support@blackark.uk@evil.com",
    "bob (at) shop.example",
    "bob at shop dot example",
    "mailto:bob",
    "javascript:alert(1)",
    "\u0431lackark.uk",
    // Sites in every alphabet, and numbers for a site.
    "\u043f\u0440\u0438\u043c\u0435\u0440.\u0440\u0444",
    "\u4f8b\u5b50.\u4e2d\u56fd",
    "\u0909\u0926\u093e\u0939\u0930\u0923.\u092d\u093e\u0930\u0924",
    "shop.\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf\u0bbe",
    "shop.\u0e44\u0e17\u0e22",
    "shop.\u0645\u0635\u0631",
    "192.168.1.20/x",
    "192.168.1.20?x",
    "192.168.1.20:8080",
    "[::1]/x",
    // Other kinds of link.
    "ftp:evil",
    "ftps://evil",
    "file:///C:/x",
    "file:C:\\x",
    "\\\\server\\share",
    "\\\\192.168.1.20\\share",
    "//server/share",
    "tel:+302101234567",
    "tel: 2101234567",
    "sms:+302101234567",
    "SMSTO:2101234567",
    "callto:somebody",
    "whatsapp:x",
    "zoommtg:x",
    "slack:x",
    "msteams:x",
    "steam:x",
    "intent:x",
    "magnet:x",
    "webcal:x",
    // A site's name in words.
    "evil dot com",
    "Evil  Dot  Com/x",
    "evil τελεία gr",
  ])("refused: %s", (text) => {
    expect(onlyOurLinks(text)).toBe(false);
    expect(onlyOurLinks(`Hello, ${text} and more.`)).toBe(false);
  });

  test("the work grows with the length of the text, not with its square", () => {
    for (const bit of [
      "a.",
      "a@",
      "https:",
      "blackark.uk/",
      "a ",
      "-.",
      "1.",
    ]) {
      expect([bit, growth(onlyOurLinks, bit) < 8]).toEqual([bit, true]);
    }
  }, 60_000);
});
