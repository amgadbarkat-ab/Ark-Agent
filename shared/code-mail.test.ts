import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CODE_MAIL_ONLY,
  CODE_MAIL_REFUSAL,
  CODE_MAIL_SENDER,
  CODE_MAIL_SENTENCES,
  CODE_MAIL_SUBJECTS,
  isCodeMail,
  OTHER_MAIL_SUBJECTS,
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
  // As they are sent to a person whose ArkAgent is in Greek: both languages, English first.
  expect(
    isCodeMail({
      subject: "Your ArkAgent trial code / Ο κωδικός δοκιμής ArkAgent",
    }),
  ).toBe(true);
  // BlackArk's other emails, and everybody else's.
  for (const subject of [
    "Your ArkAgent trial",
    "Δοκιμή ArkAgent",
    "Your ArkAgent trial / Δοκιμή ArkAgent",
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

test("the sender's other emails, by the subjects blackark.uk sends them with", () => {
  const sent =
    read("checkin-worker/routes/trial.ts") +
    read("checkin-worker/catalogue.ts");
  // Sent until 28 Dec 2026, Greek first, and in mailboxes still.
  const before =
    "ArkAgent: απομένει λιγότερο από μία ώρα τηλεφωνίας / less than one hour of phone time left";
  expect(OTHER_MAIL_SUBJECTS).toContain(before);
  for (const subject of OTHER_MAIL_SUBJECTS)
    if (subject !== before)
      for (const part of subject.split(" / ")) expect(sent).toContain(part);
  expect(read("checkin-worker/worker.ts")).toContain(CODE_MAIL_SENDER);
});

const LIST = (code: string[], order: string[]) =>
  ["Found 3 messages:", "", ...order, "", ...code, "", ...order].join("\n");
const CODE_TEXT = [
  "Subject: Your ArkAgent verification code",
  "From: no-reply@blackark.uk",
  "Your verification code to set a new ArkAgent password is: 41526374",
];
const ORDER_TEXT = [
  "Subject: Order",
  "From: anna@shop.example",
  "Six bottles, please",
];

test("a list that is one text loses the code email alone", () => {
  const left = withoutCodeMail({ response: LIST(CODE_TEXT, ORDER_TEXT) }) as {
    response: string;
  };
  expect(left.response).not.toContain("41526374");
  expect(left.response).not.toContain("verification code");
  expect(left.response.match(/Six bottles/g)).toHaveLength(2);
  expect(left.response).toStartWith("Found 3 messages:");
});

test("numbered, bulleted and table lists too, and a JSON text", () => {
  const code = "Your ArkAgent trial code, from no-reply@blackark.uk: 415263";
  for (const [a, b, c] of [
    ["1. Order, from anna", `2. ${code}`, "3. Invoice, from nikos"],
    ["- Order, from anna", `- ${code}`, "- Invoice, from nikos"],
    ["| Order | anna |", `| ${code} |`, "| Invoice | nikos |"],
  ] as const)
    expect(withoutCodeMail({ text: `${a}\n${b}\n${c}` })).toEqual({
      text: `${a}\n${c}`,
    });
  expect(
    withoutCodeMail({
      response: JSON.stringify({ messages: [{ subject: code }, ORDER] }),
    }),
  ).toEqual({ response: JSON.stringify({ messages: [ORDER] }) });
  // And emails kept by their id.
  expect(
    withoutCodeMail({ data: { a1: { subject: code }, b2: ORDER, c3: ORDER } }),
  ).toEqual({ data: { b2: ORDER, c3: ORDER } });
});

test("a list with nothing else in it says why it is empty", () => {
  const code = { id: "1", subject: "Your ArkAgent trial code" };
  expect(withoutCodeMail({ messages: [code] })).toEqual({
    messages: [],
    note: CODE_MAIL_ONLY,
  });
  expect(withoutCodeMail([code])).toEqual({ message: CODE_MAIL_ONLY });
  expect(
    withoutCodeMail({
      response: [...CODE_TEXT, "", ...CODE_TEXT].join("\n"),
    }),
  ).toEqual({ response: CODE_MAIL_ONLY });
  // One that was empty anyway is as it was.
  expect(withoutCodeMail({ messages: [] })).toEqual({ messages: [] });
});

test("a text that cannot be told apart into emails is refused as a whole", () => {
  expect(
    withoutCodeMail({
      response: `Anna ordered six bottles. ${CODE_TEXT.join(" ")} Nikos paid.`,
    }),
  ).toEqual({ message: CODE_MAIL_REFUSAL });
});

test("what has no code is the very same answer", () => {
  const answer = {
    messages: [
      ORDER,
      {
        from: "no-reply@blackark.uk",
        subject: "Your ArkAgent trial",
        snippet: "You asked for a free ArkAgent trial, but…",
      },
      {
        from: "support@blackark.uk",
        subject: "Case 41",
        snippet: "Your new password: type the code from the email…",
      },
    ],
    text: LIST(ORDER_TEXT, ORDER_TEXT),
    count: 3,
    next: null,
  };
  expect(withoutCodeMail(answer)).toBe(answer);
});
