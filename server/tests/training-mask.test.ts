import { describe, expect, test } from "bun:test";
import { maskCounts, trainingTier } from "../../shared/training";
import { maskText } from "../src/training/mask";

/** Made-up details only. */
describe("masking before anything goes to BlackArk", () => {
  test.each([
    ["Call me on +30 210 123 4567 today", "Call me on [phone] today"],
    ["Το κινητό μου είναι 6900000001.", "Το κινητό μου είναι [phone]."],
    [
      "Τηλ. 210 1234567, ρωτήστε για τη Μαρία",
      "Τηλ. [phone], ρωτήστε για τη Μαρία",
    ],
    ["0030 2101234567", "[phone]"],
    ["(021) 0123 4567", "[phone]"],
    [
      "Write to maria.p+lab@demo-clinic.example please",
      "Write to [email] please",
    ],
    ["Γράψτε στο μαρία@παράδειγμα.gr", "Γράψτε στο [email]"],
    ["ΑΜΚΑ 01018000001", "ΑΜΚΑ [amka]"],
    ["ΑΦΜ: 123456789", "ΑΦΜ: [tax number]"],
    ["Α.Φ.Μ. 123456789 και τέλος", "Α.Φ.Μ. [tax number] και τέλος"],
    ["VAT number EL123456789", "VAT number [tax number]"],
    ["IBAN GR16 0110 1250 0000 0001 2300 695", "IBAN [iban]"],
    ["card 4242 4242 4242 4242 exp 12/29", "card [card] exp 12/29"],
    ["password: hunter2!", "password: [key]"],
    ["Ο κωδικός είναι Abc123", "Ο κωδικός είναι [key]"],
    ["the PIN is 4821", "the PIN is [key]"],
    ["use sk_live_FAKEFAKEFAKE1234 now", "use [key] now"],
    ["https://x.example/reset?token=abc", "https://x.example/[link]"],
    ["https://user:pw@x.example/a", "https://x.example/[link]"],
    ["from 192.168.1.20", "from [ip]"],
  ])("%s", (given, masked) => {
    expect(maskText(given)).toBe(masked);
  });

  test.each([
    "Opening hours 09:00-18:00, Monday to Friday",
    "Appointment on 22/12/2026 at 10:30",
    "Αύριο 22-12-2026 στις 10:30",
    "Order 10452 costs €1,250.00 for 12 pieces",
    "Version 0.1.78, up 25% since 2025",
    "Τρίτη 3 Μαρτίου, 5 άτομα",
  ])("leaves alone: %s", (text) => {
    expect(maskText(text)).toBe(text);
  });

  test("it does not find a name or what is told about a person: the screen must say so", () => {
    const text = "Η Μαρία Παπαδοπούλου έχει διαβήτη";
    expect(maskText(text)).toBe(text);
  });

  test("masking twice changes nothing more, and the count says what was masked", () => {
    const once = maskText("a@b.example, c@d.example, 6900000001");
    expect(maskText(once)).toBe(once);
    expect(maskCounts(once)).toEqual({ "[email]": 2, "[phone]": 1 });
  });

  test("a long hostile text is masked in good time", () => {
    const started = performance.now();
    maskText(
      `${"1 ".repeat(60_000)}${"a@".repeat(30_000)}${"(0".repeat(30_000)}`,
    );
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

test("the price is the cheapest that covers the number chosen", () => {
  const cents = (n: number) => trainingTier(n)?.monthlyCents ?? null;
  expect([1, 2, 5, 6, 10, 11, 20].map(cents)).toEqual([
    1500, 2500, 2500, 5000, 5000, 10000, 10000,
  ]);
  expect([0, 21, 1.5, -1, Number.NaN].map(cents)).toEqual([
    null,
    null,
    null,
    null,
    null,
  ]);
});
