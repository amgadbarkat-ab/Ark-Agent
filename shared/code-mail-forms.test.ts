/** BlackArk's emails with a code, in the forms mail services give them. */
import { expect, test } from "bun:test";
import { CODE_MAIL_REFUSAL, isCodeMail, withoutCodeMail } from "./code-mail";

const OURS = "BlackArk <no-reply@blackark.uk>";
const GREEK =
  "Ο κωδικός επαλήθευσης για νέο κωδικό πρόσβασης στο ArkAgent είναι: 41526374";
const ENGLISH =
  "Your verification code to set a new ArkAgent password is: 41526374";
const ORDER = { id: "2", subject: "Order", messageText: "Six bottles, please" };
const refused = { message: CODE_MAIL_REFUSAL };

const quoted = (text: string) =>
  [...Buffer.from(text)]
    .map((byte) =>
      byte > 126 || byte === 61
        ? `=${byte.toString(16).toUpperCase().padStart(2, "0")}`
        : String.fromCharCode(byte),
    )
    .join("")
    .replace(/((?:=..|[^=]){60})/g, "$1=\r\n");
const wrapped = (text: string) =>
  Buffer.from(text).toString("base64").replace(/.{76}/g, "$&\r\n");
const mime = (encoding: string, body: string) =>
  `From: ${OURS}\r\nSubject: Renamed\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}\r\n--ark-1--\r\n`;

const FORMS: Record<string, Record<string, unknown>> = {
  "the header in a list": {
    subject: "Renamed",
    internetMessageHeaders: [
      { name: "Received", value: "x" },
      { name: "x-ark-mail", value: "Code" },
    ],
    bodyPreview: "…",
  },
  "the header in a list of another name": {
    subject: "Renamed",
    header_list: [
      ["Received", "x"],
      ["X-Ark-Mail", "code"],
    ],
  },
  "the header as a field": {
    subject: "Renamed",
    headers: { "X-Ark-Mail": ["code"] },
    text: "41526374",
  },
  "the headers as a JSON text": {
    subject: "Renamed",
    meta: JSON.stringify([{ name: "X-Ark-Mail", value: "code" }]),
  },
  "a preview without the sentence, from the sender": {
    from: { emailAddress: { address: "no-reply@blackark.uk" } },
    subject: "Renamed",
    bodyPreview: "…ArkAgent είναι: 41526374",
  },
  "a preview object": {
    sender: OURS,
    subject: "Renamed",
    messageText: "",
    preview: { subject: "Renamed", body: "BlackArk" },
  },
  "a text cut off": { from: OURS, subject: "Renamed", messageText: "Ο κω..." },
  "quoted-printable, in Greek": {
    subject: "Renamed",
    raw: mime("quoted-printable", quoted(GREEK)),
  },
  "quoted-printable, in English": {
    subject: "Renamed",
    messageText: quoted(ENGLISH),
  },
  "base64 inside a raw email": {
    subject: "Renamed",
    raw: mime(
      "base64",
      wrapped(`${GREEK}\n\nΠληκτρολογήστε τον στο ArkAgent.`),
    ),
  },
  "a raw email that is base64 itself": {
    subject: "Renamed",
    raw: Buffer.from(mime("base64", wrapped(GREEK))).toString("base64url"),
  },
  "a quoted-printable email that is base64 itself": {
    id: "1",
    raw: Buffer.from(mime("quoted-printable", quoted(GREEK))).toString(
      "base64url",
    ),
  },
  "HTML with characters written as numbers": {
    subject: "Renamed",
    html: `<p>${[...GREEK].map((one) => (/[Α-ώ]/.test(one) ? `&#${one.codePointAt(0)};` : one)).join("")}</p>`,
  },
  "HTML with marks and tags between": {
    subject: "Renamed",
    html: "<p>Your veri&shy;fication <b>code</b> to set a new&nbsp;Ark<wbr>Agent password<br>is: 41526374</p>",
  },
  "a subject in quoted words": {
    subject: `=?utf-8?Q?${quoted("Ο_κωδικός").replace(/=\r\n/g, "")}?= =?utf-8?Q?${quoted("_δοκιμής_ArkAgent").replace(/=\r\n/g, "")}?=`,
  },
  "a letter split over two words": {
    subject: (() => {
      const bytes = Buffer.from("Ο κωδικός δοκιμής ArkAgent");
      return [bytes.subarray(0, 4), bytes.subarray(4)]
        .map((part) => `=?UTF-8?B?${part.toString("base64")}?=`)
        .join("\r\n ");
    })(),
  },
  "the older Greek charset": {
    subject: `=?windows-1253?Q?=CF_=EA=F9=E4=E9=EA=FC=F2_=E4=EF=EA=E9=EC=DE=F2_ArkAgent?=`,
  },
  "a JSON text with escapes": {
    subject: "Renamed",
    messageText: `{"body": "${[...GREEK].map((one) => (one.charCodeAt(0) > 126 ? `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}` : one)).join("")}"`,
  },
};

for (const [name, mail] of Object.entries(FORMS))
  test(`left out, and not opened: ${name}`, () => {
    expect(
      withoutCodeMail({ data: { messages: [ORDER, mail, ORDER] } }),
    ).toEqual({ data: { messages: [ORDER, ORDER] } });
    expect(withoutCodeMail({ data: mail })).toEqual(refused);
  });

test("in one text: a cut preview, an encoded email, and a code before its email", () => {
  const order = "From: anna@shop.example\nSubject: Order\nSix bottles";
  const list = (one: string) => ({
    response: [order, one, order].join("\n\n"),
  });
  const left = { response: [order, order].join("\n\n") };
  for (const one of [
    `From: ${OURS}\nSubject: Renamed\nSnippet: είναι: 41526374`,
    `From: ${OURS}\nSubject: Renamed\n${quoted(GREEK)}`,
    `From: ${OURS}\nSubject: Renamed\n${wrapped(GREEK)}`,
  ])
    expect(withoutCodeMail(list(one))).toEqual(left);
  // Where the email begins is not certain: none of it is shown.
  expect(
    withoutCodeMail(
      list(
        "41526374\nFrom: no-reply@blackark.uk\nSubject: Your ArkAgent trial code",
      ),
    ),
  ).toEqual(refused);
});

test("ArkAgent's own mail tools: by the text, and by a preview when there are no headers", () => {
  const preview = "BlackArk";
  const from = "no-reply@blackark.uk";
  expect(isCodeMail({ subject: "Fwd", header: "", text: GREEK })).toBe(true);
  expect(isCodeMail({ subject: "Fwd", header: "", preview: ENGLISH })).toBe(
    true,
  );
  expect(isCodeMail({ subject: "Renamed", header: null, from, preview })).toBe(
    true,
  );
  // The headers are there and have no mark, or the subject is another of the sender's.
  expect(isCodeMail({ subject: "Renamed", header: "", from, preview })).toBe(
    false,
  );
  expect(
    isCodeMail({ subject: "Your ArkAgent trial", header: null, from, preview }),
  ).toBe(false);
});

test("a very long answer is read in a moment", () => {
  const started = performance.now();
  for (const text of [
    "A".repeat(3_000_000),
    "<".repeat(3_000_000),
    "=?a?b?".repeat(400_000),
    "=C".repeat(1_000_000),
    "a\n".repeat(1_000_000),
    `${"word ".repeat(400_000)}no-reply@blackark.uk`,
    Buffer.alloc(3_000_000, 7).toString("base64"),
  ])
    withoutCodeMail({ messages: [{ subject: "x", text }], response: text });
  expect(performance.now() - started).toBeLessThan(20_000);
}, 30_000);
