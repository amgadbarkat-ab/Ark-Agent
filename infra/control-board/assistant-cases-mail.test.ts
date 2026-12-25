import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { closeBoard, mailbox, setup } from "./assistant-test-helpers";
import { FAILED_SENDER, UNCONFIRMED_SENDER } from "./intake";

afterEach(closeBoard);

const OTHER = "other@else.example";

describe("mail that reaches the assistant as part of a case", () => {
  test("only from the case's own address or one known for the customer; of the rest it learns the number", async () => {
    const { t, browser, csrf, call, fromApp, mail } = await setup({
      mailer: mailbox(),
    });
    await fromApp();
    await browser.post("/cases/1", {
      csrf,
      action: "reply",
      body: "Please try again.",
    });
    t.clock.now += 60_000;
    await mail("m1@x", "[Case #1] hello", "STRANGER-WORDS", OTHER);
    await mail("m2@x", "Re: [Case #1]", "STRANGER-AGAIN", OTHER);
    const [listed] = (await call("GET", "/operator/cases")).body.cases;
    expect(listed).toMatchObject({
      number: 1,
      status: "waiting",
      unanswered: false,
      lastMessageAt: "2026-11-18T10:00:00.000Z",
    });
    const seen = await call("GET", "/operator/cases/1");
    expect(seen.text).not.toContain("STRANGER");
    expect(seen.body.heldBack).toBe(2);
    expect(seen.body.messages).toHaveLength(1);
    expect(seen.body.case.unanswered).toBe(false);
    // Staff see them, with the warning, as before.
    const page = (await browser.get("/cases/1")).text;
    expect(page).toContain("STRANGER-WORDS");
    expect(page).toContain(UNCONFIRMED_SENDER);
    // The customer's own message makes it unanswered again.
    await mail(
      "m3@x",
      "Re: [Case #1]",
      "Still the same.",
      "maria@shop.example",
    );
    const again = await call("GET", "/operator/cases/1");
    expect(again.body.case.unanswered).toBe(true);
    expect(again.body.messages.at(-1)).toMatchObject({
      text: "Still the same.",
      senderConfirmed: true,
    });
    expect(again.body.heldBack).toBe(2);
  });

  test("a case from an unknown customer is answered: the address that opened it is its own", async () => {
    const mailer = mailbox();
    const { browser, csrf, call, mail } = await setup({ mailer });
    await mail("m1@x", "It does not start", "First.", "new@home.example", {
      fromName: "New",
    });
    await mail("m2@x", "Re: [Case #1] x", "Second.", "NEW@home.example");
    await mail("m3@x", "Re: [Case #1] x", "STRANGER-WORDS", OTHER);
    const seen = await call("GET", "/operator/cases/1");
    expect(seen.body.case).toMatchObject({
      subject: "It does not start",
      unanswered: true,
    });
    expect(seen.body.messages.map((one: { text: string }) => one.text)).toEqual(
      ["First.", "Second."],
    );
    expect(seen.body.heldBack).toBe(1);
    expect(seen.text).not.toContain("STRANGER");
    expect(
      (
        await call("POST", "/operator/cases/1/replies", {
          id: randomUUID(),
          text: "Please try again.",
        })
      ).status,
    ).toBe(201);
    await browser.post("/cases/1", {
      csrf,
      action: "reply",
      body: "Please try again.",
    });
    expect(mailer.sent.map((one) => one.to)).toEqual([
      "desk@example.com",
      "new@home.example",
    ]);
  });

  test("a message that failed the mail system's check is held back, whatever address it shows", async () => {
    const { browser, call, fromApp, mail } = await setup();
    await fromApp();
    const failed = { check: "failed" as const };
    await mail(
      "m1@x",
      "Re: [Case #1]",
      "FAILED-WORDS",
      "maria@shop.example",
      failed,
    );
    await mail(
      "m2@x",
      "FAILED-SUBJECT",
      "FAILED-WORDS",
      "new@home.example",
      failed,
    );
    const known = await call("GET", "/operator/cases/1");
    expect(known.body.heldBack).toBe(1);
    expect(known.text).not.toContain("FAILED");
    // It opened this case, so the subject is held back with it.
    const opened = await call("GET", "/operator/cases/2");
    expect(opened.body).toMatchObject({
      case: { subject: null, unanswered: false },
      messages: [],
      heldBack: 1,
    });
    expect(opened.text).not.toContain("FAILED");
    for (const number of [1, 2])
      expect((await browser.get(`/cases/${number}`)).text).toContain(
        FAILED_SENDER.replaceAll("'", "&#39;"),
      );
  });

  test("mail from before this was kept is held back; what came from the app is not", async () => {
    const { t, call, fromApp, mail } = await setup();
    await fromApp();
    await mail("m1@x", "Re: [Case #1]", "OLD-WORDS", "maria@shop.example");
    await mail("m2@x", "OLD-SUBJECT", "OLD-WORDS", "new@home.example");
    await t.sql.run("DELETE FROM case_mail_checks");
    const app = await call("GET", "/operator/cases/1");
    expect(app.body).toMatchObject({
      case: { subject: "Gmail stopped", unanswered: true },
      heldBack: 1,
    });
    expect(app.body.messages).toHaveLength(1);
    const old = await call("GET", "/operator/cases/2");
    expect(old.body).toMatchObject({
      case: { subject: null, unanswered: false },
      messages: [],
      heldBack: 1,
    });
    expect(app.text + old.text).not.toContain("OLD-");
  });

  test("before the schema step mail still becomes cases and notes", async () => {
    const { t, browser, mail } = await setup();
    await t.sql.run("DROP TABLE case_mail_checks");
    await mail("m1@x", "It does not start", "First.", "new@home.example");
    await mail("m2@x", "Re: [Case #1] x", "Second.", "new@home.example");
    const page = (await browser.get("/cases/1")).text;
    expect(page).toContain("First.");
    expect(page).toContain("Second.");
  });

  test("only a clear pass counts for the assistant; for staff such mail carries no warning, but the reason", async () => {
    const { t, browser, csrf, press, call, fromApp, mail } = await setup({
      mailer: mailbox(),
    });
    await fromApp();
    await mail("m1@x", "Re: [Case #1]", "UNCLEAR-WORDS", "maria@shop.example", {
      check: undefined,
    });
    await mail("m2@x", "UNCLEAR-SUBJECT", "UNCLEAR-WORDS", "new@home.example", {
      check: undefined,
    });
    for (const number of [1, 2]) {
      const seen = await call("GET", `/operator/cases/${number}`);
      expect(seen.text).not.toContain("UNCLEAR");
      expect(seen.body.heldBack).toBe(1);
    }
    const reason = "Not given to the assistant: not clearly from this address";
    const waits = "Mail waits for a person";
    for (const number of [1, 2]) {
      const page = (await browser.get(`/cases/${number}`)).text;
      expect(page).toContain("UNCLEAR-WORDS");
      expect(page).not.toContain("UNCONFIRMED SENDER");
      expect(page.split(reason)).toHaveLength(2);
      expect(page.split(waits)).toHaveLength(2);
    }
    const listed = async () =>
      (await browser.get("/cases")).text.split(waits).length - 1;
    expect(await listed()).toBe(2);
    // An answer of the assistant's does not take it away; a person's note or reply does.
    await call("POST", "/operator/cases/1/replies", {
      id: randomUUID(),
      text: "Please try again.",
    });
    expect(await listed()).toBe(2);
    await browser.post("/cases/1", { csrf, action: "note", body: "Read it." });
    expect(await listed()).toBe(1);
    await browser.post("/cases/2", { csrf, action: "reply", body: "Hello." });
    expect(await listed()).toBe(0);
    await mail("m3@x", "Re: [Case #1]", "More.", OTHER);
    expect(await listed()).toBe(1);
    // With the assistant off every case waits for a person, so nothing is marked.
    await press({ action: "cases-off" });
    expect(await listed()).toBe(0);
    expect((await browser.get("/cases/1")).text).not.toContain(
      "Not given to the assistant",
    );
    expect(await t.sql.all("SELECT * FROM case_mail_checks")).toHaveLength(3);
  });

  test("each reason has its fixed words, in Greek too", async () => {
    const { t, browser, fromApp, mail } = await setup();
    await fromApp();
    const me = "maria@shop.example";
    await mail("m1@x", "Re: [Case #1]", "One.", OTHER);
    await mail("m2@x", "Re: [Case #1]", "Two.", me, { check: "failed" });
    await mail("m3@x", "Re: [Case #1]", "Three.", me, { check: undefined });
    await mail("m4@x", "Re: [Case #1]", "Four.", me);
    await mail("m5@x", "Re: [Case #1]", "Five.", me);
    await t.sql.run(
      "DELETE FROM case_mail_checks WHERE note_id = (SELECT MAX(id) FROM case_notes)",
    );
    const reasons = async () =>
      [
        ...(await browser.get("/cases/1")).text.matchAll(
          /(?:Not given to the assistant|Δεν δόθηκε στον βοηθό): ([^<]+)</g,
        ),
      ].map((found) => found[1]);
    expect(await reasons()).toEqual([
      "from another address",
      "failed the sender check",
      "not clearly from this address",
      "arrived before the sender check",
    ]);
    browser.cookies.set("ark_board_lang", "el");
    const greek = await reasons();
    expect(greek).toHaveLength(4);
    expect(greek.join()).not.toMatch(/[a-z]/i);
  });
});
