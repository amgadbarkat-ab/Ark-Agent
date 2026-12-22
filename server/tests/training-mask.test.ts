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
    ["ΑΦΜ: 090000045", "ΑΦΜ: [tax number]"],
    ["Α.Φ.Μ. 090000045 και τέλος", "Α.Φ.Μ. [tax number] και τέλος"],
    ["VAT number EL090000045", "VAT number EL[tax number]"],
    ["IBAN GR16 0110 1250 0000 0001 2300 695", "IBAN [iban]"],
    ["card 4242 4242 4242 4242 exp 12/29", "card [card] exp 12/29"],
    ["password: hunter2!", "password: [key]"],
    ["Ο κωδικός είναι Abc123", "Ο κωδικός είναι [key]"],
    ["the PIN is 4821", "the PIN is [key]"],
    ["use sk_live_FAKEFAKEFAKE1234 now", "use [key] now"],
    ["https://x.example/reset?token=abc", "https://x.example/[link]"],
    ["https://user:pw@x.example/a", "https://x.example/[link]"],
    ["from 192.168.1.20", "from [ip]"],
    // Security Engineer, 22 Dec 2026: every way each is really written.
    ["210.123.4567", "[phone]"],
    ["(210) 123 4567", "[phone]"],
    ["τηλ:2101234567", "τηλ:[phone]"],
    ["τηλ.2101234567", "τηλ.[phone]"],
    ["210/1234567", "[phone]"],
    ["123456789", "[number]"],
    ["090000045", "[tax number]"],
    ["Το ΑΦΜ μου είναι 090000045", "Το ΑΦΜ μου είναι [tax number]"],
    ["EL090000045", "EL[tax number]"],
    ["090 000 045", "[tax number]"],
    ["gr1601101250000000012300695", "[iban]"],
    ["IBAN GB82 WEST 1234 5698 7654 32 please", "IBAN [iban] please"],
    ["4242.4242.4242.4242", "[card]"],
    ["4242  4242  4242  4242", "[card]"],
    ["Ταυτότητα ΑΒ 123456", "Ταυτότητα [id]"],
    ["ΑΒ123456, Χ 123456", "[id], [id]"],
    ["passport AE1234567", "passport [id]"],
    ["Ο κωδικός μου είναι άσπρη γάτα 7", "Ο κωδικός μου είναι [key]"],
    ["Κωδικός Wi-Fi: καλημερα2026", "Κωδικός Wi-Fi: [key]"],
    ["pass: hunter2", "pass: [key]"],
    ["pwd=hunter2", "pwd=[key]"],
    ["PIN 4821", "PIN [key]"],
    ['{"password": "two words"}', '{"password": [key]}'],
    [
      "password: correct horse battery. Then call me",
      "password: [key]. Then call me",
    ],
    ["Authorization: Bearer abcDEF123456", "Authorization: Bearer [key]"],
    ["wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "[key]"],
    ["ghs_FAKEFAKEFAKEFAKE", "[key]"],
    ["GOCSPX-FAKEfakeFAKE", "[key]"],
    ["5f4dcc3b5aa765d61d8327deb882cf99", "[key]"],
    ["postgres://app:hunter2@db.example/main", "[link]"],
    ["maria [at] demo.example", "[email]"],
    // The second look: numbers that begin like a date, and what a document or a page adds.
    ["210.32.24.567", "[phone]"],
    ["210-32-24-567", "[phone]"],
    ["210/32/24/567", "[phone]"],
    ["6944.12.34.56", "[phone]"],
    ["6944-12-3456", "[phone]"],
    ["2310-55-1234", "[phone]"],
    ["22.10.55.12.34", "[phone]"],
    ["01-01-80-12345", "[amka]"],
    ["125-00-2320-012300-695", "[number]"],
    ["99123456", "[phone]"],
    ["τηλ 22 123456", "τηλ [phone]"],
    ["τηλέφωνο: 123 4567", "τηλέφωνο: [phone]"],
    ["210–1234567", "[phone]"],
    ["210\u20111234567", "[phone]"],
    ["210\u202f123\u00a04567", "[phone]"],
    ["210\u200b1234567", "[phone]"],
    ["Password hunter2", "Password [key]"],
    ["Κωδικός\nhunter2", "Κωδικός\n[key]"],
    ["το PIN μου 4821", "το PIN μου [key]"],
    ["cvv: 123", "cvv: [key]"],
    ['accessToken: "abcd"', "accessToken: [key]"],
    ["ΑΒ.123456", "[id]"],
    ["αβ123456", "[id]"],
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
    "2026-12-22 10:30, then 23/12/2026",
    "Closed 24/12/2026-02/01/2027, and 1.5.27",
    "Call them on 22/12/2026 at 10:30, in 2 days",
    "The password must have 8 letters",
    "Κωδικός προϊόντος: Α-45 μπλε, 12 τεμάχια",
    "Ο κωδικός του πελάτη είναι ΠΕΛ-12",
    "Το κλειδί είναι η καλή εξυπηρέτηση",
    "The token limit of the model is 4000 words",
    "Phone them within 3 days, or 45 minutes",
    "1.250,00 € το τεμάχιο, 1.234.567,89 συνολικά",
    "Ask politely, then offer the first free slot of the day",
    "docs/ark/14-data-protection.md",
    "send_monthly_customer_report",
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

  test("any text is masked in good time: twice as long takes twice as long", () => {
    const size = 300_000;
    for (const piece of [
      "a",
      "1",
      "eyJ",
      "a@",
      "(0",
      "1 ",
      "1.",
      "a.",
      "A1",
      "AB12 ",
      "+",
      "http://",
      "x://",
      "password ",
      "password: ",
      "κωδικός ",
      "-----BEGIN A-----",
      "a:1:",
      "\t",
      "a [at] ",
      "τηλ ",
      "tel",
      "1-1-",
      "1\u2013",
      "pin ",
      "aToken",
    ]) {
      const text = piece.repeat(Math.ceil(size / piece.length));
      const started = performance.now();
      maskText(text);
      expect([piece, performance.now() - started < 5000]).toEqual([
        piece,
        true,
      ]);
    }
  }, 60_000);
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
