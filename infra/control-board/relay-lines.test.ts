import { afterEach, describe, expect, test } from "bun:test";
import { escapeHtml } from "./html";
import { manageExtension } from "./manage";
import { type TestBoard, testBoard } from "./test-helpers";

/**
 * Every line on the phone relay, with its carrier, on the board (Amgad, 4 Dec 2026: every function
 * reflected on the board). The relay answers GET /board/lines; the cron keeps it as the
 * "relay-lines" snapshot; the Phone numbers page lists every line, and a customer's page the lines
 * billed to them. Read-only: a line's carrier is changed with the relay's CLI.
 */
let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function signedIn() {
  const t = await testBoard((sql) => [
    manageExtension({ sql, blackark: null, stripe: null }),
  ]);
  current = t;
  await t.addAccount("maria", "support");
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  return { t, browser };
}

/** The section about the relay's lines, from its heading to the next h2 (or the end). */
function section(page: string, heading: string): string {
  const start = page.indexOf(`<h2>${heading}</h2>`);
  if (start < 0) return "";
  const next = page.indexOf("<h2>", start + 4);
  return page.slice(start, next < 0 ? undefined : next);
}

/** A table row's cells as text, for the row that mentions `key`. */
function row(page: string, key: string): string[] {
  const found = [...page.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map((m) => m[1] ?? "")
    .find((r) => r.includes(key));
  if (!found) return [];
  return [...found.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) =>
    (m[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

describe("the Phone numbers page: lines on the phone relay", () => {
  test("a row per line: name, number, carrier, SIP domain, billed customer, fallback", async () => {
    const { browser } = await signedIn();
    const page = (await browser.get("/numbers")).text;
    const lines = section(page, "Lines on the phone relay");
    expect(lines).not.toBe("");
    expect(row(lines, "+302101234567")).toEqual([
      "demo-shop",
      "+302101234567",
      "Twilio",
      "–",
      "demo-shop",
      "yes",
    ]);
    expect(row(lines, "+302107654321")).toEqual([
      "demo-taverna",
      "+302107654321",
      "Telnyx",
      "SIP on blackark.sip.twilio.com",
      "demo-taverna",
      "no",
    ]);
    expect(row(lines, "+302109990001")[2]).toBe("Vonage");
    expect(row(lines, "+302109990002")[2]).toBe("SignalWire");
    expect(row(lines, "+302109990003")[2]).toBe("Plivo");
    expect(row(lines, "+302109990002")[4]).toBe("Not billed");
    // A customer the board has is linked to their page; one it does not have is not.
    expect(lines).toContain('<a href="/customers/demo-shop">demo-shop</a>');
    expect(lines).toContain(
      '<a href="/customers/demo-taverna">demo-taverna</a>',
    );
    expect(lines).toContain("demo-newcomer");
    expect(lines).not.toContain('href="/customers/demo-newcomer"');
    // Read-only: no form, and the note says where a carrier is changed.
    expect(lines).not.toContain("<form");
    expect(lines).toContain(
      escapeHtml(
        "Read-only. A line's carrier is changed on the relay with its CLI (cli.ts provider-line), which refuses the change during a live call.",
      ),
    );
  });

  test("in Greek", async () => {
    const { browser } = await signedIn();
    await browser.get("/lang?to=el&back=%2Fnumbers");
    const page = (await browser.get("/numbers")).text;
    const lines = section(page, "Γραμμές στον αναμεταδότη τηλεφωνίας");
    expect(lines).not.toBe("");
    expect(row(lines, "+302107654321")).toEqual([
      "demo-taverna",
      "+302107654321",
      "Telnyx",
      "SIP στο blackark.sip.twilio.com",
      "demo-taverna",
      "όχι",
    ]);
    expect(row(lines, "+302109990002")[4]).toBe("Χωρίς χρέωση");
    expect(lines).toContain("Πάροχος");
    expect(lines).toContain("Μόνο για ανάγνωση.");
    expect(lines).not.toContain("Read-only.");
  });

  test("not connected: says so, and how to connect it", async () => {
    const { t, browser } = await signedIn();
    t.sources.relayLinesConnected = false;
    await t.refresh();
    const lines = section(
      (await browser.get("/numbers")).text,
      "Lines on the phone relay",
    );
    expect(lines).toContain(
      escapeHtml(
        "The phone relay's lines are not connected: set RELAY_LINES_URL and RELAY_BOARD_TOKEN.",
      ),
    );
    expect(lines).not.toContain("+302101234567");
  });

  test("a failed refresh keeps the last lines, marked as old", async () => {
    const { t, browser } = await signedIn();
    t.sources.relayLinesDown = true;
    t.clock.now += 600_000;
    await t.refresh();
    const lines = section(
      (await browser.get("/numbers")).text,
      "Lines on the phone relay",
    );
    expect(lines).toContain("Could not refresh. Showing data from");
    expect(row(lines, "+302101234567")[2]).toBe("Twilio");
  });
});

describe("a customer's page: their lines on the phone relay", () => {
  test("shows the lines billed to the customer, with their carrier", async () => {
    const { browser } = await signedIn();
    const page = (await browser.get("/customers/demo-taverna")).text;
    const lines = section(page, "Lines on the phone relay");
    expect(row(lines, "+302107654321")).toEqual([
      "demo-taverna",
      "+302107654321",
      "Telnyx",
      "SIP on blackark.sip.twilio.com",
      "no",
    ]);
    expect(lines).not.toContain("+302101234567");
  });

  test("in Greek", async () => {
    const { browser } = await signedIn();
    await browser.get("/lang?to=el&back=%2F");
    const page = (await browser.get("/customers/demo-shop")).text;
    const lines = section(page, "Γραμμές στον αναμεταδότη τηλεφωνίας");
    expect(row(lines, "+302101234567")).toEqual([
      "demo-shop",
      "+302101234567",
      "Twilio",
      "–",
      "ναι",
    ]);
  });

  test("no section for a customer with no line on the relay", async () => {
    const { browser } = await signedIn();
    const page = (await browser.get("/customers/demo-bakery")).text;
    expect(page).not.toContain("Lines on the phone relay");
  });
});
