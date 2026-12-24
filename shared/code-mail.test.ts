import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CODE_MAIL_REFUSAL,
  CODE_MAIL_SENTENCES,
  CODE_MAIL_SUBJECTS,
  isCodeMail,
  withoutCodeMail,
} from "./code-mail";

const infra = join(import.meta.dir, "..", "infra");
const read = (path: string) => readFileSync(join(infra, path), "utf8");

test("the subjects and sentences are the ones blackark.uk sends, on one.com and on the Worker", () => {
  const php =
    read("blackark-checkin/checkin/password/index.php") +
    read("blackark-checkin/checkin/trial/index.php");
  const worker =
    read("checkin-worker/routes/password.ts") +
    read("checkin-worker/routes/trial.ts");
  for (const text of [...CODE_MAIL_SUBJECTS, ...CODE_MAIL_SENTENCES]) {
    expect(php).toContain(text);
    expect(worker).toContain(text);
  }
});

test("a code email is known by its header, or by its subject, forwarded or answered too", () => {
  expect(isCodeMail({ subject: "Something new", header: " Code " })).toBe(true);
  expect(isCodeMail({ subject: "Your ArkAgent verification code" })).toBe(true);
  expect(isCodeMail({ subject: "Fwd: Ο κωδικός επαλήθευσης ArkAgent" })).toBe(
    true,
  );
  // BlackArk's other emails, and everybody else's.
  for (const subject of [
    "Your ArkAgent trial",
    "Δοκιμή ArkAgent",
    "Case 41: your question about ArkAgent",
    "Your verification code",
    "",
  ])
    expect(isCodeMail({ subject })).toBe(false);
  expect(isCodeMail({})).toBe(false);
});

const base64 = (text: string) => Buffer.from(text).toString("base64url");
const ORDER = {
  id: "2",
  subject: "Order",
  messageText: "Six bottles, please",
};

test("a mail service's list loses the code email and keeps the rest", () => {
  const code = {
    id: "1",
    subject: "Ο κωδικός επαλήθευσης ArkAgent",
    messageText: "…",
  };
  expect(
    withoutCodeMail({ messages: [code, ORDER], nextPageToken: "n" }),
  ).toEqual({ messages: [ORDER], nextPageToken: "n" });
  // As Gmail gives one: the text in base64, inside parts.
  const parts = {
    id: "3",
    payload: {
      headers: [{ name: "From", value: "no-reply@blackark.uk" }],
      parts: [
        {
          mimeType: "text/plain",
          body: {
            data: base64(
              "Your verification code to set a new ArkAgent password is: 41526374",
            ),
          },
        },
      ],
    },
  };
  expect(withoutCodeMail({ data: { messages: [ORDER, parts] } })).toEqual({
    data: { messages: [ORDER] },
  });
});

test("one opened by itself is refused as a whole, however it is encoded", () => {
  const refused = { message: CODE_MAIL_REFUSAL };
  expect(
    withoutCodeMail({
      id: "1",
      payload: {
        headers: [{ name: "Subject", value: "Your ArkAgent trial code" }],
      },
      snippet: "…",
    }),
  ).toEqual(refused);
  expect(
    withoutCodeMail({
      raw: base64(
        "From: no-reply@blackark.uk\r\nX-Ark-Mail: code\r\n\r\nNDE1MjYzNzQ=",
      ),
    }),
  ).toEqual(refused);
  expect(
    withoutCodeMail({
      subject: `=?UTF-8?B?${Buffer.from("Ο κωδικός δοκιμής ArkAgent").toString("base64")}?=`,
      text: "…",
    }),
  ).toEqual(refused);
  expect(withoutCodeMail(ORDER)).toEqual(ORDER);
  expect(withoutCodeMail(null)).toBeNull();
});
