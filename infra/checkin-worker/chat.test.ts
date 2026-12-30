/**
 * The live chat over both services: the app's message goes through the real check-in Worker to the real
 * Control Board, and what the board shows comes back. A stand-in for the board cannot show that the
 * two disagree about what a message looks like.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { casesExtension } from "../control-board/cases";
import { caseChat, liveChat } from "../control-board/livechat";
import {
  ORIGIN,
  type TestBoard,
  testBoard,
} from "../control-board/test-helpers";
import { localD1 } from "./standins";
import { signedText, sodiumKeyPair } from "./test-helpers";
import { createWorker } from "./worker";

const SECRET = "intake-secret-for-tests-0123456789abcdef";
const INSTALL = "aaaa1111-0000-4000-8000-000000000001";

let board: TestBoard | null = null;
afterEach(() => {
  board?.cleanup();
  board = null;
});

type Shown = {
  chat: { status: string; case: number | null } | null;
  messages: Array<{ id: string; from: string; text: string }>;
};

async function setup() {
  const made = await testBoard((sql, clock) => [
    casesExtension(sql, { chat: caseChat(sql) }),
    liveChat(sql, {
      secret: SECRET,
      mailer: { send: async () => undefined },
      notify: "desk@example.com",
      now: () => clock.now,
    }),
  ]);
  board = made;
  const keys = sodiumKeyPair();
  const { d1, db } = localD1(":memory:");
  const worker = createWorker({
    config: () => ({
      trial_public_keys: [keys.public],
      intake_url: `${ORIGIN}/intake/app`,
      intake_secret: SECRET,
      chat_open: true,
    }),
    mailer: () => ({ send: async () => undefined }),
    now: () => Math.floor(made.clock.now / 1000),
    log: () => undefined,
    fetch: (url, init) => made.board.fetch(new Request(url, init), "192.0.2.9"),
  });
  const { payload, signature } = await signedText(keys.secret, {
    customer: { id: "demo-shop", name: "Demo" },
    endsAt: "2099-01-01T00:00:00Z",
  });
  const app = async (text: string | null, language = "en") => {
    const response = await worker.fetch(
      new Request("https://blackark.uk/checkin/support/chat/", {
        method: "POST",
        headers: { "cf-connecting-ip": "192.0.2.1" },
        body: JSON.stringify({
          customerId: "demo-shop",
          installId: INSTALL,
          person: "a".repeat(64),
          language,
          appVersion: "0.1.82",
          proof: { kind: "profile", profile: payload, signature },
          message: text === null ? null : { id: randomUUID(), text },
        }),
      }),
      { DB: d1 },
    );
    return { status: response.status, body: (await response.json()) as Shown };
  };
  // Any first request makes the tables; 24/7 support is then paid.
  await app(null);
  db.exec(
    "INSERT INTO support_plans (subscription_id, customer_id, status, started_at, updated_at) VALUES ('sub_1', 'demo-shop', 'active', 1, 1)",
  );
  return { app, board: made };
}

describe("the live chat, from the app to the Control Board and back", () => {
  for (const [language, words, person] of [
    ["en", "This is an automatic reply", "Talk to a person"],
    ["el", "Αυτή είναι μια αυτόματη απάντηση", "Μιλήστε με άνθρωπο"],
  ] as const)
    test(`the first message is answered at once by the automatic reply (${language})`, async () => {
      const { app } = await setup();
      const { status, body } = await app("Where is the help guide?", language);
      expect(status).toBe(200);
      expect(body.chat).toEqual({ status: "open", case: null });
      expect(body.messages.map((one) => one.from)).toEqual([
        "customer",
        "blackark",
      ]);
      const reply = body.messages[1]?.text ?? "";
      expect(reply).toContain(words);
      expect(reply).toContain(person);
      expect(reply.match(/https:\/\/blackark\.uk\/\S+/g)).toHaveLength(3);
      // And it is still there when the app looks again.
      expect((await app(null, language)).body.messages).toHaveLength(2);
    });

  test("a second message that is not a yes gets the short note", async () => {
    const { app, board: made } = await setup();
    await app("Where is the help guide?");
    made.clock.now += 1000;
    const { body } = await app("I mean the printed one.");
    expect(body.messages.map((one) => one.from)).toEqual([
      "customer",
      "blackark",
      "customer",
      "blackark",
    ]);
    expect(body.messages[3]?.text).toContain("Nobody has read your messages");
    expect(body.chat?.case).toBeNull();
  });

  test("a yes brings a person, whose answer comes back", async () => {
    const { app, board: made } = await setup();
    await app("Where is the help guide?");
    made.clock.now += 1000;
    const asked = await app("I would like to talk to a person.");
    const number = asked.body.chat?.case;
    expect(number).toBeNumber();
    await made.addAccount("maria", "support");
    const browser = made.browser();
    await browser.signIn("maria", made.code("maria"));
    made.clock.now += 1000;
    const page = (await browser.get("/livechat/1")).text;
    const answered = await browser.post("/livechat/1", {
      csrf: /name="csrf" value="([^"]+)"/.exec(page)?.[1] ?? "",
      after: /name="after" value="(\d+)"/.exec(page)?.[1] ?? "",
      action: "reply",
      body: "It is on our website.",
    });
    expect(answered.status).toBe(303);
    const { body } = await app(null);
    expect(body.messages.map((one) => one.text)).toEqual([
      "Where is the help guide?",
      expect.stringContaining("automatic reply"),
      "I would like to talk to a person.",
      "It is on our website.",
    ]);
  });
});
