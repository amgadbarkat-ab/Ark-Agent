import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { closeBoard, mailbox, setup } from "./assistant-test-helpers";

afterEach(closeBoard);

type Setup = Awaited<ReturnType<typeof setup>>;
const PRESS: [string, (at: Setup) => Promise<unknown>, number][] = [
  ["switched off", ({ press }) => press({ action: "cases-off" }), 403],
  [
    "its key ended",
    ({ press }) => press({ action: "end", kind: "cases", id: "1" }),
    401,
  ],
  [
    "its owner disabled",
    ({ t }) => t.sql.run("UPDATE accounts SET status = 'disabled'"),
    401,
  ],
  [
    "its hour over",
    async ({ t }) => {
      t.clock.now += 3_600_000;
    },
    401,
  ],
  [
    "the case closed",
    ({ t }) => t.sql.run("UPDATE cases SET status = 'closed'"),
    401,
  ],
  [
    "a person has the case",
    ({ t }) => t.sql.run("UPDATE cases SET owner = 'maria'"),
    409,
  ],
];

describe("access is cut at once, also for a request that is under way", () => {
  for (const [name, change, status] of PRESS)
    for (const what of ["replies", "notes"])
      test(`${name} while the text of one of its ${what} still comes in`, async () => {
        const mailer = mailbox();
        const at = await setup({ mailer });
        await at.fromApp();
        const token = await at.open(1);
        const id = randomUUID();
        let send = () => {};
        const text = new ReadableStream({
          start(stream) {
            send = () => {
              stream.enqueue(
                new TextEncoder().encode(
                  JSON.stringify({ id, text: "Please try again." }),
                ),
              );
              stream.close();
            };
          },
        });
        const answer = at.ask("POST", `/operator/cases/1/${what}`, token, text);
        // It was let in, and waits for the text.
        while (
          !(await at.t.sql.first("SELECT 1 FROM case_keys WHERE writes = 1"))
        )
          await Bun.sleep(1);
        await change(at);
        send();
        expect((await answer).status).toBe(status);
        expect(mailer.sent).toEqual([]);
        expect(await at.t.sql.all("SELECT id FROM case_replies")).toEqual([]);
        expect(await at.t.sql.all("SELECT id FROM assistant_writes")).toEqual(
          [],
        );
        expect(
          await at.t.sql.all(
            "SELECT id FROM case_notes WHERE author LIKE 'assistant:%'",
          ),
        ).toEqual([]);
      });

  for (const [name, change, status] of PRESS)
    test(`${name} just before the email goes out`, async () => {
      const mailer = mailbox();
      let at: Setup | null = null;
      at = await setup({
        mailer,
        beforeEmail: async () => at && (await change(at)),
      });
      await at.fromApp();
      const token = await at.open(1);
      const answer = await at.ask("POST", "/operator/cases/1/replies", token, {
        id: randomUUID(),
        text: "Please try again.",
      });
      expect(answer.status).toBe(status);
      expect(mailer.sent).toEqual([]);
      for (const table of [
        "case_replies",
        "assistant_writes",
        "case_reply_claims",
      ])
        expect(await at.t.sql.all(`SELECT * FROM ${table}`)).toEqual([]);
    });
});
