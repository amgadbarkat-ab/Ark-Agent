import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readAudit } from "./audit";
import { casesExtension, getCase, notes, openCase, reachOf } from "./cases";
import { appIntake, signIntake } from "./intake";
import {
  giveCases,
  liveChat,
  messagesOf,
  remindWaiting,
  saysYes,
  sendAlerts,
  sweepChats,
} from "./livechat";
import { appReplies, repliesOf } from "./replies";
import { Browser, ORIGIN, type TestBoard, testBoard } from "./test-helpers";
import { chatDesk, chatRounds, type Env } from "./worker";

const SECRET = "intake-secret-for-tests-0123456789abcdef";
const INSTALL = "aaaa1111-0000-4000-8000-000000000001";
const ANNA = "a".repeat(64);
const BILL = "b".repeat(64);
const DAY = 86_400_000;

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

/** The last message on a chat's page, as its forms send it. */
const afterOn = (page: string) =>
  /name="after" value="(\d+)"/.exec(page)?.[1] ?? "";

async function setup(
  role: "support" | "read-only" = "support",
  /** Whether the board may send email. */
  canMail = true,
) {
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const post = { down: false };
  const desk = {
    mailer: {
      send: async (mail: { to: string; subject: string; text: string }) => {
        if (post.down) throw new Error("down");
        mails.push(mail);
      },
    },
    notify: "desk@example.com",
  };
  const t = await testBoard((sql, clock) => [
    casesExtension(sql),
    liveChat(sql, {
      secret: SECRET,
      ...(canMail ? desk : { notify: desk.notify }),
      now: () => clock.now,
    }),
  ]);
  current = t;
  await t.addAccount("maria", role);
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  const app = async (
    body: Record<string, unknown>,
    secret = SECRET,
  ): Promise<{
    status: number;
    body: {
      chat: { id: number; status: string; case: number | null } | null;
      canWrite: boolean;
      messages: Array<{ id: string; from: string; text: string }>;
    };
  }> => {
    const text = JSON.stringify({
      customerId: "demo-shop",
      installId: INSTALL,
      person: ANNA,
      language: "en",
      plan: "paid",
      appVersion: "0.1.78",
      message: null,
      open: true,
      ...body,
    });
    const time = String(Math.floor(t.clock.now / 1000));
    const nonce = randomBytes(18).toString("base64url");
    const response = await t.board.fetch(
      new Request(`${ORIGIN}/intake/chat`, {
        method: "POST",
        body: text,
        headers: {
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": signIntake(secret, time, nonce, text),
        },
      }),
      "192.0.2.9",
    );
    return { status: response.status, body: await response.json() };
  };
  /** One message, and nothing else. */
  const say = (text: string, more: Record<string, unknown> = {}) =>
    app({ message: { id: randomUUID(), text }, ...more });
  /** A message to a person: in a new chat, the customer then asks for one. */
  const write = async (text: string, more: Record<string, unknown> = {}) => {
    const sent = await say(text, more);
    const chat = sent.body.chat;
    return sent.status === 200 && chat?.status === "open" && chat.case === null
      ? say("yes", more)
      : sent;
  };
  const act = async (id: number, fields: Record<string, string>) => {
    const page = await browser.get(`/livechat/${id}`);
    return browser.post(`/livechat/${id}`, {
      csrf: Browser.csrfFrom(page.text),
      once: /name="once" value="([0-9a-f]{32})"/.exec(page.text)?.[1] ?? "",
      after: afterOn(page.text),
      ...fields,
    });
  };
  /** A person answers on the chat's own page. */
  const answer = (id: number, body: string) =>
    act(id, { action: "reply", body });
  /** A person ends the chat, having read what `page` shows. */
  const close = (id: number, page: string) =>
    browser.post(`/livechat/${id}`, {
      csrf: Browser.csrfFrom(page),
      after: afterOn(page),
      action: "close",
    });
  return {
    t,
    browser,
    app,
    say,
    write,
    act,
    answer,
    close,
    mails,
    desk,
    post,
  };
}

describe("a customer writes from the app", () => {
  test("the message is on the board, and the answer is in the app", async () => {
    const { app, say, write, browser, answer } = await setup();
    const first = await write("Hello");
    expect(first.status).toBe(200);
    expect(first.body.chat).toEqual({ id: 1, status: "open", case: 1 });
    await say("The line <b>does not</b> answer");
    const list = await browser.get("/livechat");
    expect(list.text).toContain("Waiting for a person");
    expect(list.text).toContain("&lt;b&gt;does not&lt;/b&gt;");
    expect(list.text).not.toContain("<b>does not</b>");
    expect((await answer(1, "Which <i>number</i>?")).status).toBe(303);
    const seen = await app({});
    expect(seen.body.messages.slice(-2).map((m) => [m.from, m.text])).toEqual([
      ["customer", "The line <b>does not</b> answer"],
      ["blackark", "Which <i>number</i>?"],
    ]);
    // The customer never reads who at BlackArk wrote it; staff do.
    expect(JSON.stringify(seen.body)).not.toContain("maria");
    const page = (await browser.get("/livechat/1")).text;
    expect(page).toContain("BlackArk (maria)");
    expect(page).toContain("Which &lt;i&gt;number&lt;/i&gt;?");
    expect((await browser.get("/livechat")).text).toContain("Answered");
  });

  test("the same message sent again is one message", async () => {
    const { t, app, mails } = await setup();
    const message = { id: randomUUID(), text: "Hello" };
    await app({ message });
    const again = await app({ message });
    expect(again.body.messages.length).toBe(2);
    expect((await messagesOf(t.sql, 1)).length).toBe(1);
    const yes = { id: randomUUID(), text: "yes" };
    await app({ message: yes });
    await app({ message: yes });
    expect((await messagesOf(t.sql, 1)).length).toBe(2);
    expect(mails.length).toBe(1);
  });

  test("a chat is one person's: not a colleague's, another install's or another customer's", async () => {
    const { app, say, write } = await setup();
    await say("Mine");
    for (const other of [
      { person: BILL },
      { installId: "bbbb2222-0000-4000-8000-000000000002" },
      { customerId: "other-shop" },
    ]) {
      const seen = await app(other);
      expect(seen.body.chat).toBeNull();
      expect(seen.body.messages).toEqual([]);
    }
    expect((await write("Theirs", { person: BILL })).body.chat?.id).toBe(2);
    expect((await app({})).body.messages.length).toBe(2);
  });

  test("only blackark.uk's signature opens it, and only a proper message is taken", async () => {
    const { app } = await setup();
    expect((await app({}, "x".repeat(40))).status).toBe(403);
    for (const bad of [
      { person: "anna@example.com" },
      { language: "de" },
      { plan: "none" },
      { customerId: "unverified" },
      { message: { id: "1", text: "Hi" } },
      { message: { id: randomUUID(), text: "   " } },
      { message: { id: randomUUID(), text: "x".repeat(4001) } },
    ])
      expect((await app(bad)).status, JSON.stringify(bad)).toBe(400);
  });

  test("while the board cannot send email, or the chat is closed to this customer, no chat starts", async () => {
    const { app, write } = await setup("support", false);
    expect((await write("Hello")).status).toBe(409);
    expect((await app({})).body).toEqual({
      chat: null,
      canWrite: false,
      messages: [],
    });
    current?.cleanup();
    const other = await setup();
    expect((await other.write("Hello", { open: false })).status).toBe(409);
    expect((await other.app({ open: "yes" })).status).toBe(400);
    expect(await other.t.sql.all("SELECT id FROM chats")).toEqual([]);
  });

  test("limits: messages in ten minutes, and new chats a day", async () => {
    const { t, say, write } = await setup();
    for (let i = 0; i < 20; i++) expect((await say(`n${i}`)).status).toBe(200);
    expect((await say("one more")).status).toBe(429);
    t.clock.now += 11 * 60_000;
    expect((await write("later")).status).toBe(200);
    for (const person of ["b", "c", "d", "e"])
      expect((await write("x", { person: person.repeat(64) })).status).toBe(
        200,
      );
    expect((await write("x", { person: "f".repeat(64) })).status).toBe(429);
    t.clock.now += DAY;
    expect((await write("again")).body.chat?.status).toBe("open");
  });

  test("two first messages at once open one chat, one case and one email", async () => {
    const { t, say, mails } = await setup();
    await Promise.all([say("one"), say("two")]);
    expect(await t.sql.all("SELECT id FROM chats")).toHaveLength(1);
    await Promise.all([say("yes"), say("yes")]);
    expect(await t.sql.all("SELECT number FROM cases")).toHaveLength(1);
    expect(await messagesOf(t.sql, 1)).toHaveLength(4);
    expect(mails).toHaveLength(1);
  });
});

describe("on the overview", () => {
  /** What the overview says for one tile: its number, where it leads, and whether it stands out. */
  const tile = (page: string, label: string) => {
    const found = new RegExp(
      `<div class="tile( warn)?"><span class="n">(\\d+)</span><a href="([^"]*)">${label}</a>`,
    ).exec(page);
    return found
      ? { n: Number(found[2]), href: found[3], warn: found[1] !== undefined }
      : null;
  };

  test("the open cases and the open chats are counted, also when there are none", async () => {
    const { browser, say, write, t } = await setup();
    const at = async (path = "/") => {
      const page = (await browser.get(path)).text;
      return [tile(page, "Open support cases"), tile(page, "Open live chats")];
    };
    const cases = "/cases";
    const chats = "/livechat";
    expect(await at()).toEqual([
      { n: 0, href: cases, warn: false },
      { n: 0, href: chats, warn: false },
    ]);

    // A chat with only the automatic reply is open, and is no case yet.
    await say("Hello");
    expect(await at()).toEqual([
      { n: 0, href: cases, warn: false },
      { n: 1, href: chats, warn: true },
    ]);
    // Another person asks for BlackArk: a second chat, and still no case.
    await write("Can I talk to somebody?", { person: "b".repeat(64) });
    expect(await at()).toEqual([
      { n: 0, href: cases, warn: false },
      { n: 2, href: chats, warn: true },
    ]);

    // A real case: every open state counts; solved and closed do not.
    await openCase(
      t.sql,
      {
        customerId: "demo-shop",
        channel: "email",
        language: "en",
        priority: "normal",
        plan: "paid",
        subject: "Invoice",
      },
      "maria",
      t.clock.now,
    );
    for (const [status, n] of [
      ["open", 1],
      ["waiting", 1],
      ["solved", 0],
      ["closed", 0],
    ] as const) {
      await t.sql.run("UPDATE cases SET status = ?", status);
      expect((await at())[0]?.n, status).toBe(n);
    }
    await t.sql.run("UPDATE chats SET status = 'closed'");
    expect((await at())[1]).toEqual({ n: 0, href: chats, warn: false });

    await browser.get("/lang?to=el&back=%2F");
    const greek = (await browser.get("/")).text;
    expect(tile(greek, "Ανοιχτές υποθέσεις υποστήριξης")?.n).toBe(0);
    expect(tile(greek, "Ανοιχτές ζωντανές συνομιλίες")?.n).toBe(0);
  });

  test("they show before the first check-in data, and to a read-only account", async () => {
    const { browser, say, t } = await setup("read-only");
    await say("Hello");
    await t.sql.run("DELETE FROM snapshots");
    const page = (await browser.get("/")).text;
    expect(page).toContain("No check-in data yet.");
    expect(tile(page, "Open live chats")?.n).toBe(1);
  });
});

describe("the automatic reply", () => {
  test("the first message gets a fixed reply that says what it is and offers a person; nobody is emailed and no case is made", async () => {
    const { t, app, say, mails, browser } = await setup();
    const sent = await say("What does it <b>cost</b>?");
    expect(sent.body.chat).toEqual({ id: 1, status: "open", case: null });
    expect(sent.body.canWrite).toBe(true);
    expect(sent.body.messages.map((m) => m.from)).toEqual([
      "customer",
      "blackark",
    ]);
    const reply = sent.body.messages[1]?.text ?? "";
    expect(reply).toContain("automatic reply");
    expect(reply).toContain("nobody has read your message yet");
    expect(reply).toContain("Talk to a person");
    expect(reply).toContain("https://blackark.uk/");
    expect(reply).not.toMatch(/\bAI\b|assistant|\bbot\b/i);
    const greek = await say("Γεια", { person: BILL, language: "el" });
    expect(greek.body.messages[1]?.text).toContain("αυτόματη απάντηση");
    expect(greek.body.messages[1]?.text).toContain("https://blackark.uk/el/");
    // It is the same however often it is read, and it is not a message of the chat.
    expect((await app({})).body.messages).toEqual(sent.body.messages);
    expect(await messagesOf(t.sql, 1)).toHaveLength(1);
    expect(mails).toEqual([]);
    expect(await t.sql.all("SELECT number FROM cases")).toEqual([]);
    expect(await giveCases(t.sql, t.clock.now)).toBe(0);
    expect((await browser.get("/livechat")).text).toContain(
      "Has not asked for a person",
    );
    const page = (await browser.get("/livechat/auto-1")).text;
    expect(page).toContain("BlackArk (automatic reply)");
    expect(page).toContain("has not asked for a person yet");
    expect(page).not.toContain("<textarea");
  });

  test("the customer asks for a person: then the case, its hour and the email start, and the automatic reply comes once", async () => {
    const { t, app, say, mails, answer } = await setup();
    const message = { id: randomUUID(), text: "It stopped" };
    await app({ message });
    t.clock.now += 20 * 60_000;
    // The first message sent again is not a yes.
    expect((await app({ message })).body.chat?.case).toBeNull();
    const asked = await say("yes");
    expect(asked.body.chat?.case).toBe(1);
    expect(mails).toHaveLength(1);
    expect((await getCase(t.sql, 1))?.sla_due_at).toBe(
      new Date(t.clock.now + 60 * 60_000).toISOString(),
    );
    t.clock.now += 60_000;
    await answer(1, "Hello, this is Maria");
    t.clock.now += 60_000;
    await say("Thanks");
    expect((await app({})).body.messages.map((m) => m.from)).toEqual([
      "customer",
      "blackark",
      "customer",
      "blackark",
      "customer",
    ]);
  });

  test("only a yes brings a person: anything else gets a short reminder that nobody has read it", async () => {
    const { t, app, say, mails } = await setup();
    await say("yes");
    const more = await say("My phone line is down");
    expect(more.body.chat?.case).toBeNull();
    expect(more.body.messages.map((m) => m.from)).toEqual([
      "customer",
      "blackark",
      "customer",
      "blackark",
    ]);
    const note = more.body.messages[3]?.text ?? "";
    expect(note).toContain("automatic reply");
    expect(note).toContain("Nobody has read");
    expect(note).toContain("answer yes");
    expect(mails).toEqual([]);
    expect(await giveCases(t.sql, t.clock.now)).toBe(0);
    expect((await say("Yes, please")).body.chat?.case).toBe(1);
    expect(mails).toHaveLength(1);
    // With a person, no more automatic words.
    await say("Are you there?");
    const seen = (await app({})).body.messages;
    expect(seen.filter((m) => m.from === "blackark")).toHaveLength(2);
    expect(seen.map((m) => m.text).slice(-2)).toEqual([
      "Yes, please",
      "Are you there?",
    ]);
  });

  test("a yes in Greek and English, and the words of the app's button; not a no, a thank you or a question", () => {
    for (const yes of [
      "yes",
      "YES!",
      "Yes, my line is down",
      "yeah",
      "ναι",
      "Ναί",
      "ΝΑΙ παρακαλώ",
      "nai",
      "I would like to talk to a person.",
      "Can I speak with a human?",
      "Θα ήθελα να μιλήσω με άνθρωπο.",
      "Άνθρωπο",
      "human",
    ])
      expect(saysYes(yes), yes).toBe(true);
    for (const other of [
      "no",
      "όχι",
      "No, thank you",
      "I don't want to talk to a person",
      "Δεν θέλω να μιλήσω με άνθρωπο",
      "Thanks, I found it",
      "What does it cost?",
      "My phone line is down",
      "A person called me twice",
      "yesterday it worked",
      "Ναιρόμπι",
    ])
      expect(saysYes(other), other).toBe(false);
  });

  test("a chat that stayed with the automatic reply goes after a quiet week", async () => {
    const { t, app, say } = await setup();
    await say("What does it cost?");
    t.clock.now += 6 * DAY;
    await sweepChats(t.sql, t.clock.now);
    expect((await app({})).body.chat?.status).toBe("open");
    t.clock.now += 2 * DAY;
    await sweepChats(t.sql, t.clock.now);
    expect((await app({})).body.chat).toBeNull();
    expect(await t.sql.all("SELECT id FROM chat_messages")).toEqual([]);
  });
});

describe("people answer", () => {
  test("a customer who asked for a person is an urgent case at once, due within the hour, and BlackArk is emailed without the words", async () => {
    const { t, write, mails } = await setup();
    const asked = t.clock.now;
    await write("Private words");
    expect(await getCase(t.sql, 1)).toMatchObject({
      customer_id: "demo-shop",
      channel: "in-app",
      priority: "urgent",
      status: "new",
      subject: "Live chat",
      source_ref: "chat:1",
      sla_due_at: new Date(asked + 60 * 60_000).toISOString(),
    });
    expect((await reachOf(t.sql, 1))?.install_id).toBe(INSTALL);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "desk@example.com" });
    expect(mails[0]?.subject).toBe("Live chat #1 needs a person (urgent)");
    expect(mails[0]?.text).toContain("/livechat/1\n");
    expect(`${mails[0]?.subject} ${mails[0]?.text}`).not.toMatch(/case/i);
    // Until somebody answers, more messages are not more emails.
    await write("Anybody?");
    expect(mails).toHaveLength(1);
    const all = JSON.stringify([
      mails,
      await notes(t.sql, 1),
      await readAudit(t.sql, 500, 0),
    ]);
    expect(all).not.toContain("Private words");
  });

  test("no bot has a way in", async () => {
    const { t, write } = await setup();
    await write("Help");
    for (const path of ["/operator/chats", "/operator/chats/1"]) {
      const response = await t.board.fetch(
        new Request(`${ORIGIN}${path}`, {
          headers: { authorization: `Bearer ${"t".repeat(40)}` },
        }),
        "192.0.2.10",
      );
      expect(response.status, path).not.toBe(200);
      expect(await response.text()).not.toContain("Help");
    }
  });

  test("a read-only account reads and does not answer", async () => {
    const { t, write, browser, answer } = await setup("read-only");
    await write("Hi");
    const page = (await browser.get("/livechat/1")).text;
    expect(page).toContain("not change them");
    expect(page).not.toContain("<textarea");
    expect((await answer(1, "Hello")).status).toBe(403);
    expect(await repliesOf(t.sql, 1)).toEqual([]);
  });

  test("an answer to an older message goes out, and the page says that the customer wrote meanwhile", async () => {
    const { t, write, browser, answer } = await setup();
    await write("It <b>stopped</b>");
    const page = (await browser.get("/livechat/1")).text;
    await write("Wait, it is on fire");
    const sent = await browser.post("/livechat/1", {
      csrf: Browser.csrfFrom(page),
      after: afterOn(page),
      action: "reply",
      body: "Restart it",
    });
    expect(sent.status).toBe(409);
    expect(sent.text).toContain("Your reply was sent");
    expect(sent.text).toContain("on fire");
    // It was sent, so it is not in the box to be sent again.
    expect(sent.text).toMatch(/<textarea[^>]*><\/textarea>/);
    expect((await getCase(t.sql, 1))?.status).toBe("open");
    expect((await answer(1, "Unplug it")).status).toBe(303);
    expect((await getCase(t.sql, 1))?.status).toBe("waiting");
  });

  test("an empty or a too long answer is not sent, nor one to a chat that is over, and the words stay in the box", async () => {
    const { t, write, answer } = await setup();
    await write("Hi");
    expect((await answer(1, "   ")).status).toBe(400);
    expect((await answer(1, "x".repeat(4001))).status).toBe(400);
    await t.sql.run("UPDATE cases SET status = 'closed' WHERE number = 1");
    const late = await answer(1, "Too late");
    expect(late.status).toBe(409);
    expect(late.text).toContain("closed");
    expect(await repliesOf(t.sql, 1)).toEqual([]);
  });

  test("a Greek chat is answered without an English copy, and every answer is read in the chat", async () => {
    const { t, app, write, answer, browser } = await setup();
    await write("Σταμάτησε", { language: "el" });
    expect((await answer(1, "Ποια γραμμή;")).status).toBe(303);
    expect((await repliesOf(t.sql, 1))[0]).toMatchObject({
      body: "Ποια γραμμή;",
      english: null,
      email: "none",
    });
    await answer(1, "Έγινε");
    const seen = (await app({})).body.messages.map((m) => m.text);
    expect([seen[0], ...seen.slice(3)]).toEqual([
      "Σταμάτησε",
      "Ποια γραμμή;",
      "Έγινε",
    ]);
    expect((await browser.get("/livechat/1")).text).toContain("Έγινε");
  });

  test("bringing the page up to date does not keep an unattended session alive", async () => {
    const { t, write, browser } = await setup();
    await write("Hi");
    for (let minute = 0; minute <= 5 * 60; minute += 10) {
      t.clock.now += 10 * 60_000;
      await browser.get("/livechat/1/part");
    }
    expect((await browser.get("/livechat/1")).status).toBe(303);
  });
});

describe("a flood", () => {
  test("one customer cannot fill the board from many made-up computers", async () => {
    const { t, write, mails } = await setup();
    let taken = 0;
    for (let i = 0; i < 40; i++)
      if ((await write("x", { installId: randomUUID() })).status === 200)
        taken += 1;
    expect(taken).toBe(30);
    expect(await t.sql.all("SELECT id FROM chats")).toHaveLength(30);
    expect(mails.length).toBe(30);
    // Another customer still gets through.
    expect((await write("y", { customerId: "other-shop" })).status).toBe(200);
  });
});

describe("a live chat is no support case (Amgad, 30 Dec 2026)", () => {
  test("it is on the Live chat page only: not among the cases, open or all, nor as a case of its customer", async () => {
    const { write, browser } = await setup();
    await write("Help");
    for (const path of ["/cases", "/cases?status=all"]) {
      const page = (await browser.get(path)).text;
      expect(page, path).toContain("No cases.");
      expect(page, path).not.toContain("demo-shop");
    }
    const customer = (await browser.get("/customers/demo-shop")).text;
    expect(customer).not.toContain('href="/cases/1"');
    expect(customer).toContain('<a href="/livechat/1">Live chat #1</a> (open)');
    const chat = (await browser.get("/livechat/1")).text;
    expect(chat).not.toContain("/cases/1");
    expect((await browser.get("/livechat")).text).not.toContain("/cases/1");
  });

  test("its case number in an older link leads to the chat, and a form that was still open says that nothing was sent", async () => {
    const { t, write, browser } = await setup();
    await write("Help");
    const link = await browser.get("/cases/1");
    expect(link.status).toBe(303);
    expect(link.location).toBe("/livechat/1");
    const old = await browser.post("/cases/1", {
      csrf: Browser.csrfFrom((await browser.get("/livechat/1")).text),
      action: "reply",
      body: "Hello",
    });
    expect(old.status).toBe(409);
    expect(old.text).toContain("Not sent");
    expect(old.text).toContain('href="/livechat/1"');
    expect(await repliesOf(t.sql, 1)).toEqual([]);
  });

  test("the chat's page has its urgency, its hour, who has it and the notes", async () => {
    const { t, write, browser, act, answer } = await setup();
    await t.addAccount("nikos", "admin");
    await write("Help");
    const page = (await browser.get("/livechat/1")).text;
    expect(page).toContain("urgent");
    expect(page).toContain("Due by");
    expect(page).toContain("Nobody yet");
    expect((await act(1, { action: "assign", owner: "nikos" })).status).toBe(
      303,
    );
    expect((await act(1, { action: "assign", owner: "eve" })).status).toBe(400);
    expect((await getCase(t.sql, 1))?.owner).toBe("nikos");
    expect((await browser.get("/livechat")).text).toContain("<td>nikos</td>");
    expect(
      (await act(1, { action: "note", body: "He is <b>calling</b>" })).status,
    ).toBe(303);
    expect((await browser.get("/livechat/1")).text).toContain(
      "He is &lt;b&gt;calling&lt;/b&gt;",
    );
    t.clock.now += 61 * 60_000;
    await browser.signIn("maria", t.code("maria"));
    expect((await browser.get("/livechat")).text).toContain("overdue");
    expect((await browser.get("/livechat/1/part")).text).toContain("overdue");
    await answer(1, "Hello");
    expect((await browser.get("/livechat")).text).not.toContain("overdue");
    const log = await readAudit(t.sql, 500, 0);
    expect(log.map((one) => one.action)).toContain("chat.assign");
    expect(log.map((one) => one.action)).toContain("chat.note");
    expect(JSON.stringify(log)).not.toContain("calling");
  });

  test("closed on its page, it leaves the open chats at once, and the customer's next message starts a new one", async () => {
    const { t, app, write, answer, browser, close } = await setup();
    await write("Help");
    await answer(1, "Done");
    expect(
      (await close(1, (await browser.get("/livechat/1")).text)).status,
    ).toBe(303);
    expect((await browser.get("/livechat")).text).toContain("No chats.");
    expect((await app({})).body.chat).toMatchObject({
      id: 1,
      status: "closed",
    });
    expect((await browser.get("/livechat/1")).text).not.toContain("<select");
    expect(
      (await close(1, (await browser.get("/livechat/1")).text)).status,
    ).not.toBe(303);
    expect((await write("Something else")).body.chat?.id).toBe(2);
    expect(
      (await readAudit(t.sql, 500, 0)).filter(
        (one) => one.action === "chat.close" && one.outcome === "ok",
      ),
    ).toHaveLength(1);
  });

  test("a read-only account cannot assign, note or close", async () => {
    const { t, write, act, browser } = await setup("read-only");
    await write("Help");
    expect((await browser.get("/livechat/1")).text).not.toContain("<select");
    for (const action of ["assign", "note", "close"])
      expect(
        (await act(1, { action, body: "x", owner: "", after: "2" })).status,
        action,
      ).toBe(403);
    expect((await getCase(t.sql, 1))?.status).toBe("new");
  });

  test("chats do not use up the customer's support requests of the day, nor come back to the app as cases", async () => {
    const { t, say } = await setup();
    const signed = async (path: string, body: object) => {
      const text = JSON.stringify(body);
      const time = String(Math.floor(t.clock.now / 1000));
      const nonce = randomBytes(18).toString("base64url");
      const request = new Request(`${ORIGIN}${path}`, {
        method: "POST",
        body: text,
        headers: {
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": signIntake(SECRET, time, nonce, text),
        },
      });
      const options = { secret: SECRET, now: () => t.clock.now };
      const url = new URL(request.url);
      return (
        (await appIntake(t.sql, options).handlePublic?.(
          request.clone() as Request,
          url,
        )) ?? (await appReplies(t.sql, options).handlePublic?.(request, url))
      );
    };
    // As many chats with a person as there may be requests in a day.
    for (let i = 0; i < 25; i++) {
      const who = {
        person: String(i).padStart(64, "0"),
        installId: randomUUID(),
      };
      await say("Help", who);
      expect((await say("yes", who)).body.chat?.case).toBe(i + 1);
      t.clock.now += 60_000;
    }
    const request = {
      requestId: randomUUID(),
      customerId: "demo-shop",
      installId: INSTALL,
      appVersion: "0.1.82",
      language: "en",
      plan: "paid",
      subject: "Invoice",
      message: "Please send it again",
      urgent: false,
      diagnostics: null,
    };
    expect((await signed("/intake/app", request))?.status).toBe(201);
    await t.sql.run("UPDATE case_reach SET install_id = ?", INSTALL);
    const seen = (await (
      await signed("/intake/replies", {
        customerId: "demo-shop",
        installId: INSTALL,
      })
    )?.json()) as { cases: Array<{ case: number }> };
    expect(seen.cases.map((one) => one.case)).toEqual([26]);
  });
});

describe("one running number for every support request (Amgad, 30 Dec 2026)", () => {
  test("a chat takes the next number after the last case and the next case the one after it; page, email, customer and app all say it", async () => {
    const { t, app, say, write, browser, mails, answer } = await setup();
    const real = (subject: string) =>
      openCase(
        t.sql,
        {
          customerId: "demo-shop",
          channel: "email",
          language: "en",
          priority: "normal",
          plan: "paid",
          subject,
        },
        "maria",
        t.clock.now,
      );
    for (let i = 1; i <= 15; i++) await real(`Case ${i}`);
    // Only the automatic reply: no number, and none is used up.
    await say("Hello", { person: BILL });
    const list = (await browser.get("/livechat")).text;
    expect(list).toContain('<a href="/livechat/auto-1">No number yet</a>');
    expect((await browser.get("/livechat/auto-1")).text).toContain("Hello");
    expect((await browser.get("/livechat/1")).status).toBe(404);

    await write("Help");
    expect((await app({})).body.chat?.case).toBe(16);
    expect((await browser.get("/livechat")).text).toContain(
      '<a href="/livechat/16">#16</a>',
    );
    expect((await browser.get("/livechat/16")).text).toContain("Live chat #16");
    expect((await browser.get("/customers/demo-shop")).text).toContain(
      '<a href="/livechat/16">Live chat #16</a>',
    );
    expect(mails[0]?.subject).toBe("Live chat #16 needs a person (urgent)");
    expect(mails[0]?.text).toContain("/livechat/16\n");
    expect((await browser.get("/cases/16")).location).toBe("/livechat/16");
    expect((await answer(16, "Hello")).status).toBe(303);
    expect((await real("Next")).number).toBe(17);

    // The first chat's customer now asks too: the page that was open goes on under the number.
    await say("yes", { person: BILL });
    for (const part of ["", "/part"])
      expect((await browser.get(`/livechat/auto-1${part}`)).location).toBe(
        "/livechat/18",
      );
    expect((await app({ person: BILL })).body.chat?.case).toBe(18);
    // The chat's inner id is no number of its own anywhere.
    expect((await browser.get("/livechat")).text).not.toMatch(/#[12]</);
  });
});

describe("a chat that a person has", () => {
  test("the chat goes on with the person: a new message makes it wait again, once", async () => {
    const { t, app, write, answer, mails } = await setup();
    await write("Help");
    expect((await answer(1, "What do you see?")).status).toBe(303);
    expect((await getCase(t.sql, 1))?.status).toBe("waiting");
    t.clock.now += 60_000;
    await write("A red light");
    await write("And a sound");
    expect(await getCase(t.sql, 1)).toMatchObject({
      status: "open",
      sla_due_at: new Date(t.clock.now + 60 * 60_000).toISOString(),
    });
    expect(mails).toHaveLength(2);
    expect(
      (await notes(t.sql, 1)).filter((one) => one.body.includes("wrote again")),
    ).toHaveLength(1);
    expect(await giveCases(t.sql, t.clock.now)).toBe(0);
    expect((await app({})).body.messages.slice(2).map((m) => m.from)).toEqual([
      "customer",
      "blackark",
      "customer",
      "customer",
    ]);
  });

  test("a chat is not closed over a message nobody read, and BlackArk hears of it", async () => {
    const { t, write, browser, close, answer } = await setup();
    await write("Help");
    const old = (await browser.get("/livechat/1")).text;
    await write("One more thing");
    const refused = await close(1, old);
    expect(refused.status).toBe(409);
    expect(refused.text).toContain("Still open");
    expect(refused.text).toContain("One more thing");
    expect((await getCase(t.sql, 1))?.status).toBe("new");
    // Owed, and it goes out with the next round.
    expect(
      await sendAlerts(
        t.sql,
        {
          notify: "desk@example.com",
          mailer: { send: async () => undefined },
        },
        t.clock.now,
      ),
    ).toBe(1);
    // A chat that ended by itself goes on with the customer's next message, and is not closed at night
    // while they wait.
    await answer(1, "Done");
    await t.sql.run("UPDATE cases SET status = 'solved' WHERE number = 1");
    expect((await write("It is back")).body.chat).toMatchObject({ id: 1 });
    expect((await getCase(t.sql, 1))?.status).toBe("open");
    await t.sql.run("UPDATE cases SET status = 'solved' WHERE number = 1");
    await sweepChats(t.sql, t.clock.now);
    expect(await t.sql.first<object>("SELECT status FROM chats")).toEqual({
      status: "open",
    });
  });

  test("after its case is closed, writing again starts a new chat", async () => {
    const { t, write, mails } = await setup();
    await write("Help");
    await t.sql.run("UPDATE cases SET status = 'closed' WHERE number = 1");
    expect((await write("Something else")).body.chat).toEqual({
      id: 2,
      status: "open",
      case: 2,
    });
    expect(mails).toHaveLength(2);
  });

  test("when the chat is switched off or no longer paid, the person who has it is still written to, and no new chat starts", async () => {
    const { t, app, write, answer } = await setup();
    const off = { open: false };
    await write("Help");
    await answer(1, "Try now");
    const seen = await app(off);
    expect(seen.body.canWrite).toBe(true);
    expect(seen.body.messages.at(-1)?.text).toBe("Try now");
    expect((await write("It works", off)).status).toBe(200);
    expect((await write("Hello", { ...off, person: BILL })).status).toBe(409);
    expect(await t.sql.all("SELECT id FROM chats")).toHaveLength(1);
  });
});

describe("BlackArk always hears of it", () => {
  test("a waiting customer is told of at once, again when their hour is nearly up, and every hour until they have an answer", async () => {
    const { t, write, mails, desk } = await setup();
    await write("Help");
    expect(mails).toHaveLength(1);
    const round = async (minutes: number) => {
      t.clock.now += minutes * 60_000;
      await remindWaiting(t.sql, t.clock.now);
      await sendAlerts(t.sql, desk, t.clock.now);
      return mails.length;
    };
    expect(await round(30)).toBe(1);
    expect(await round(16)).toBe(2);
    expect(await round(5)).toBe(2);
    expect(await round(56)).toBe(3);
    expect(mails[2]?.text).toContain("still waits for a person");
    // The staff session ended meanwhile; the answer is written straight to the board.
    await t.sql.run("UPDATE chats SET waiting = 0");
    expect(await round(120)).toBe(3);
  });

  test("a closed case ends its chat at once: the app says so before the next message", async () => {
    const { t, app, write } = await setup();
    await write("Help");
    expect((await app({ open: false })).body).toMatchObject({
      chat: { status: "open", case: 1 },
      canWrite: true,
    });
    await t.sql.run("UPDATE cases SET status = 'closed' WHERE number = 1");
    expect((await app({ open: false })).body).toMatchObject({
      chat: { status: "closed", case: 1 },
      canWrite: false,
    });
  });

  test("many customers who wait are few emails, and each chat is in them", async () => {
    const { t, write, mails, desk } = await setup();
    for (let i = 0; i < 12; i++) {
      await write("Help", { customerId: `shop-${i}`, installId: randomUUID() });
      t.clock.now += 4 * 60_000;
    }
    t.clock.now += 11 * 60_000;
    for (let i = 0; i < 12 * 24; i++) {
      await remindWaiting(t.sql, t.clock.now);
      await sendAlerts(t.sql, desk, t.clock.now);
      t.clock.now += 5 * 60_000;
    }
    // One each at once when they opened their chats; then the reminders, together.
    const reminders = mails.length - 12;
    expect(reminders).toBeGreaterThan(20);
    expect(reminders).toBeLessThan(40);
    for (let i = 1; i <= 12; i++)
      expect(mails.at(-1)?.text).toContain(`/livechat/${i}\n`);
  });

  test("the same reply again answers nothing", async () => {
    const { t, write, answer } = await setup();
    await write("Help");
    await answer(1, "Try now");
    await write("Still broken");
    await answer(1, "Try now");
    expect(await t.sql.first<object>("SELECT waiting FROM chats")).toEqual({
      waiting: 1,
    });
  });

  test("a message that lands as staff close the case opens it again", async () => {
    const { t, write, browser, close } = await setup();
    await write("Help");
    const batch = t.sql.batch;
    t.sql.batch = async (statements) => {
      t.sql.batch = batch;
      await t.sql.run("UPDATE cases SET status = 'closed' WHERE number = 1");
      return batch.call(t.sql, statements);
    };
    await write("Wait");
    expect((await getCase(t.sql, 1))?.status).toBe("open");
    // The other way round: it lands after the page was read, just before the chat is closed.
    const page = (await browser.get("/livechat/1")).text;
    t.sql.batch = async (statements) => {
      if (statements[0]?.[0].includes("SET status = 'closed'")) {
        t.sql.batch = batch;
        await write("And another thing");
      }
      return batch.call(t.sql, statements);
    };
    expect((await close(1, page)).status).toBe(409);
    expect(
      await t.sql.first<object>("SELECT status, waiting FROM chats"),
    ).toEqual({ status: "open", waiting: 1 });
    expect((await getCase(t.sql, 1))?.status).toBe("open");
  });

  test("an email that is stuck is said on the Live chat page and in the log", async () => {
    const { t, write, desk, post, browser } = await setup();
    post.down = true;
    expect((await write("Help")).status).toBe(200);
    const lines: string[] = [];
    expect((await browser.get("/livechat")).text).not.toContain(
      "not going out",
    );
    t.clock.now += 11 * 60_000;
    await sendAlerts(t.sql, desk, t.clock.now, null, (l) => lines.push(l));
    expect(lines.join()).toContain("live chat #1 did not go out");
    expect((await browser.get("/livechat")).text).toContain("not going out");
    post.down = false;
    await sendAlerts(t.sql, desk, t.clock.now);
    expect((await browser.get("/livechat")).text).not.toContain(
      "not going out",
    );
  });

  test("the case is one step: stopped half-way nothing of it is there, and the next try or the next round does all of it", async () => {
    const { t, app, say, mails, desk } = await setup();
    await say("Hello");
    const broken = async (work: () => Promise<unknown>) => {
      const batch = t.sql.batch;
      t.sql.batch = async (statements) => {
        if (statements[0]?.[0].includes("INTO cases")) throw new Error("bad");
        return batch.call(t.sql, statements);
      };
      await work().catch(() => undefined);
      t.sql.batch = batch;
    };
    // The app hears an error, and sends the same message again.
    const message = { id: randomUUID(), text: "Yes" };
    await broken(() => app({ message }));
    expect(await messagesOf(t.sql, 1)).toHaveLength(2);
    expect(await t.sql.all("SELECT number FROM cases")).toEqual([]);
    expect((await app({ message })).body.chat?.case).toBe(1);
    expect((await reachOf(t.sql, 1))?.install_id).toBe(INSTALL);
    expect(mails).toHaveLength(1);
    // Or it never does: the board's own round finds it.
    await say("Hello", { person: BILL });
    await broken(() => say("Yes", { person: BILL }));
    expect(await giveCases(t.sql, t.clock.now)).toBe(1);
    await sendAlerts(t.sql, desk, t.clock.now);
    expect(mails).toHaveLength(2);
    expect((await app({ person: BILL })).body.chat?.case).toBe(2);
  });

  test("it goes to every address, and one that fails does not hold up or repeat the others", async () => {
    const { t, write, mails, desk, post } = await setup();
    const both = { ...desk, also: ["owner@example.com"] };
    post.down = true;
    await write("Help");
    expect(await sendAlerts(t.sql, both, t.clock.now)).toBe(0);
    post.down = false;
    expect(await sendAlerts(t.sql, both, t.clock.now)).toBe(1);
    expect(mails.map((one) => one.to)).toEqual([
      "desk@example.com",
      "owner@example.com",
    ]);
    expect(JSON.stringify(mails)).not.toContain("Help");
    // One address does not work: the other gets its email once, and the log says so.
    await write("Me too", { person: BILL });
    const send = desk.mailer.send;
    const lines: string[] = [];
    const one = {
      ...both,
      mailer: {
        send: async (mail: Parameters<typeof send>[0]) => {
          if (mail.to === "desk@example.com") throw new Error("no");
          await send(mail);
        },
      },
    };
    mails.length = 0;
    await t.sql.run("UPDATE chat_alerts SET sent_at = NULL WHERE chat_id = 2");
    expect(
      await sendAlerts(t.sql, one, t.clock.now, null, (l) => lines.push(l)),
    ).toBe(1);
    expect(await sendAlerts(t.sql, one, t.clock.now)).toBe(0);
    expect(mails.map((mail) => mail.to)).toEqual(["owner@example.com"]);
    expect(lines).toHaveLength(1);
    expect(lines.join()).not.toContain("@");
  });

  test("the addresses come from the board's settings", () => {
    const of = (CHAT_NOTIFY?: string) =>
      chatDesk({ MAIL_USER: "desk@example.com", CHAT_NOTIFY } as Env).also;
    expect(of()).toEqual([]);
    expect(of(" owner@example.com , second@example.com,")).toEqual([
      "owner@example.com",
      "second@example.com",
    ]);
    expect(of("DESK@example.com")).toEqual([]);
  });

  test("an email that fails is sent again until it goes out, or a person has answered", async () => {
    const { t, write, mails, desk, post, answer } = await setup();
    post.down = true;
    await write("Help");
    expect(await sendAlerts(t.sql, desk, t.clock.now)).toBe(0);
    post.down = false;
    expect(await sendAlerts(t.sql, desk, t.clock.now)).toBe(1);
    expect(await sendAlerts(t.sql, desk, t.clock.now)).toBe(0);
    expect(mails).toHaveLength(1);
    await answer(1, "Hello");
    post.down = true;
    await write("Again");
    await answer(1, "Yes?");
    post.down = false;
    expect(await sendAlerts(t.sql, desk, t.clock.now)).toBe(0);
  });

  test("one part of the five-minute round that fails does not hold up the others", async () => {
    const { t, write } = await setup();
    await write("Help");
    t.clock.now += 50 * 60_000;
    const all = t.sql.all;
    let first = true;
    t.sql.all = (async (...given: Parameters<typeof all>) => {
      if (first) {
        first = false;
        throw new Error("bad");
      }
      return all.apply(t.sql, given);
    }) as typeof all;
    const lines: string[] = [];
    await chatRounds(t.sql, {} as Env, t.clock.now, (l) => lines.push(l));
    t.sql.all = all;
    expect(lines.join()).toContain("live chat cases failed");
    expect(
      await t.sql.first<object>("SELECT sent_at FROM chat_alerts"),
    ).toEqual({ sent_at: null });
  });
});

describe("what is kept, and for how long", () => {
  test("an answered chat closes after a quiet week, its case with it, and goes a week later; one that waits stays", async () => {
    const { t, app, write, answer } = await setup();
    await write("Answered");
    await answer(1, "Done");
    await write("Never answered", { person: BILL });
    const days = async (n: number) => {
      t.clock.now += n * DAY;
      await sweepChats(t.sql, t.clock.now);
      return Promise.all(
        [ANNA, BILL].map(
          async (person) => (await app({ person })).body.chat?.status ?? "gone",
        ),
      );
    };
    expect(await days(6)).toEqual(["open", "open"]);
    expect(await days(2)).toEqual(["closed", "open"]);
    expect((await getCase(t.sql, 1))?.status).toBe("solved");
    expect((await getCase(t.sql, 2))?.status).toBe("new");
    expect(await days(8)).toEqual(["gone", "open"]);
    expect(
      await t.sql.all("SELECT id FROM chat_messages WHERE chat_id = 1"),
    ).toEqual([]);
  });

  test("a chat whose case staff work on stays, however long", async () => {
    const { t, app, write, answer } = await setup();
    await write("It stopped");
    await answer(1, "We look into it");
    await t.sql.run("UPDATE cases SET status = 'open' WHERE number = 1");
    t.clock.now += 60 * DAY;
    await sweepChats(t.sql, t.clock.now);
    expect((await app({})).body.chat?.status).toBe("open");
  });
});
