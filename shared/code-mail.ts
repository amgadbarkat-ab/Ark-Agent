/**
 * BlackArk's own emails that carry a code (setting a new password, starting a trial). A code is for the
 * person who asked for it, so a digital employee's mail tools leave these emails out, in a search, a
 * list and a read alike (server/src/plugins). BlackArk's other emails are not touched.
 *
 * THE MARK. blackark.uk puts the header `X-Ark-Mail: code` on them, and each has one of these fixed
 * subjects and opening sentences. The header is looked for wherever a mail service gives it, the subject
 * inside the subject line and the sentence in the text, whoever sent it, so a forwarded copy or a reply
 * is left out too. Each text is looked at as written and as decoded. The subjects and sentences are
 * blackark.uk's (infra/blackark-checkin and infra/checkin-worker), and shared/code-mail.test.ts keeps
 * them the same.
 *
 * A PREVIEW from blackark.uk's own sender, with no header to go by, counts as one of these unless its
 * subject is one of the sender's other emails.
 */
export const CODE_MAIL_HEADER = "X-Ark-Mail";
export const CODE_MAIL_VALUE = "code";

export const CODE_MAIL_SUBJECTS = [
  "Your ArkAgent verification code",
  "Ο κωδικός επαλήθευσης ArkAgent",
  "Your ArkAgent trial code",
  "Ο κωδικός δοκιμής ArkAgent",
] as const;

export const CODE_MAIL_SENTENCES = [
  "Your verification code to set a new ArkAgent password is:",
  "Ο κωδικός επαλήθευσης για νέο κωδικό πρόσβασης στο ArkAgent είναι:",
  "Your ArkAgent free trial code is:",
  "Ο κωδικός σας για τη δωρεάν δοκιμή ArkAgent είναι:",
] as const;

/** Who blackark.uk's own emails come from, and the subjects of those that carry no code. */
export const CODE_MAIL_SENDER = "no-reply@blackark.uk";
export const OTHER_MAIL_SUBJECTS = [
  "Your ArkAgent trial",
  "Δοκιμή ArkAgent",
  "ArkAgent: less than one hour of phone time left",
  "ArkAgent: απομένει λιγότερο από μία ώρα τηλεφωνίας / less than one hour of phone time left",
  // English first, then Greek (28 Dec 2026); the ones above are in mailboxes already.
  "Your ArkAgent trial / Δοκιμή ArkAgent",
  "ArkAgent: less than one hour of phone time left / απομένει λιγότερο από μία ώρα τηλεφωνίας",
] as const;

/** What a digital employee is told about one it asked to open. */
export const CODE_MAIL_REFUSAL =
  "This email carries a code from BlackArk for the person only. Digital employees cannot open it: the person reads it in their own mailbox.";

/** Why a list is empty, when only such emails were found. */
export const CODE_MAIL_ONLY =
  "Only emails that carry a code from BlackArk for the person were found, and they are left out: the person reads them in their own mailbox.";

/** How many more than a page a listing asks for, so one left out never leaves a gap. */
export const CODE_MAIL_SPARE = 10;

// ---- Reading a text ----------------------------------------------------------------------------

const plain = (text: string) =>
  text
    .normalize("NFC")
    // Characters nobody sees: soft hyphens, zero-width ones, direction marks.
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
const SUBJECTS = CODE_MAIL_SUBJECTS.map(plain);
const SENTENCES = CODE_MAIL_SENTENCES.map(plain);
const OTHERS = OTHER_MAIL_SUBJECTS.map(plain);
/** The header as text: "X-Ark-Mail: code", or as the name and value of a JSON text. */
const HEADER =
  /x-ark-mail[^a-z0-9]{1,12}(?:value[^a-z0-9]{1,12})?code(?![a-z0-9])/;

/** Bytes as text: UTF-8, or the charset they say they are in, or the usual Greek one. */
function fromBytes(bytes: Uint8Array, charset?: string): string {
  const utf8 = new TextDecoder().decode(bytes);
  if (!utf8.includes("\ufffd")) return utf8;
  try {
    return new TextDecoder(charset || "windows-1253").decode(bytes);
  } catch {
    return utf8;
  }
}

/** Base64 or base64url as bytes; what does not fit at its end is left off. */
function base64Bytes(text: string): Uint8Array {
  const clean = text
    .replace(/[\s=]+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const whole = clean.length % 4 === 1 ? clean.slice(0, -1) : clean;
  try {
    return Uint8Array.from(atob(whole), (char) => char.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

/** Quoted-printable: "=CE=91" as its bytes, and a line that goes on after "=". */
const quotedPrintable = (text: string, charset?: string) =>
  text.replace(/=[ \t]*\r?\n/g, "").replace(/(?:=[0-9a-f]{2})+/gi, (run) =>
    fromBytes(
      Uint8Array.from(run.slice(1).split("="), (hex) =>
        Number.parseInt(hex, 16),
      ),
      charset,
    ),
  );

const WORD = /=\?([\w-]{1,40})(?:\*[\w-]*)?\?([bq])\?([^?]*)\?=/gi;

/** Encoded words, as a header has them: neighbours are one text, and a letter can be split over two. */
const encodedWords = (text: string) =>
  text.replace(
    /=\?[\w-]{1,40}(?:\*[\w-]*)?\?[bq]\?[^?]*\?=(?:\s*=\?[\w-]{1,40}(?:\*[\w-]*)?\?[bq]\?[^?]*\?=)*/gi,
    (run) => {
      const bytes: number[] = [];
      let charset = "";
      for (const [, name, how, body] of run.matchAll(WORD)) {
        charset = name as string;
        if (how?.toLowerCase() === "b") {
          for (const byte of base64Bytes(body as string)) bytes.push(byte);
          continue;
        }
        const written = (body as string).replace(/_/g, " ");
        for (let at = 0; at < written.length; at++) {
          const hex = /^=([0-9a-f]{2})/i.exec(written.slice(at, at + 3))?.[1];
          bytes.push(hex ? Number.parseInt(hex, 16) : written.charCodeAt(at));
          if (hex) at += 2;
        }
      }
      return fromBytes(Uint8Array.from(bytes), charset);
    },
  );

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  shy: "",
  zwnj: "",
  zwj: "",
};
const character = (code: number) =>
  code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";

/** HTML as its words: a tag that ends a line is a space, any other is nothing. */
const withoutHtml = (text: string) =>
  text
    .replace(/<\/?(?:br|p|div|tr|td|th|li|h[1-6]|table)\b[^<>]*>/gi, " ")
    .replace(/<[^<>]*>/g, "")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) =>
      character(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d{1,7});/g, (_, digits: string) => character(Number(digits)))
    .replace(/&([a-z]{2,6});/gi, (whole, name: string) => {
      return ENTITIES[name.toLowerCase()] ?? whole;
    });

/** The escapes of a JSON text inside another text. */
const withoutEscapes = (text: string) =>
  text
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\r\\n|\\[nrt]/g, "\n");

/** What stands in a text as base64, whole or in the lines of an email. */
const BASE64 =
  /[A-Za-z0-9+/_-]{24,}(?:\s{1,4}[A-Za-z0-9+/_-]{40,})*(?:\s{1,4}[A-Za-z0-9+/_-]+)?/g;
const fromBase64 = (text: string) =>
  (text.match(BASE64) ?? [])
    .map((run) => fromBytes(base64Bytes(run)))
    // A picture or a document, not words.
    .filter((one) => !one.includes("\0"))
    .join("\n");

/** The text as written, and as it reads decoded: an email inside a text can be encoded more than once. */
function readings(text: string): string[] {
  const charset = /charset=["']?([\w-]{1,40})/i.exec(text)?.[1];
  const all = new Set([text]);
  let layer = [text];
  for (let depth = 0; depth < 4 && layer.length > 0; depth++) {
    const next: string[] = [];
    for (const one of layer)
      for (const read of [
        withoutHtml(
          withoutEscapes(quotedPrintable(encodedWords(one), charset)),
        ),
        fromBase64(one),
      ]) {
        if (read === "" || all.has(read)) continue;
        all.add(read);
        next.push(read);
      }
    layer = next;
  }
  return [...all].map(plain);
}

/** Whether a text is, or holds, one of these emails. */
const marks = (text: string) =>
  readings(text).some(
    (one) =>
      HEADER.test(one) ||
      SUBJECTS.some((subject) => one.includes(subject)) ||
      SENTENCES.some((sentence) => one.includes(sentence)),
  );

const isOther = (subject: string) =>
  readings(subject).some((one) => OTHERS.includes(one.trim()));

// ---- One email, from ArkAgent's own mail tools -------------------------------------------------

/**
 * Whether an email is one of these: by its header, its subject or its text, in full or as a preview.
 * `header` is null when the service did not give the email's headers, and "" when it has none like it.
 */
export function isCodeMail(mail: {
  subject?: string | null;
  header?: string | null;
  from?: string | null;
  text?: string | null;
  preview?: string | null;
}): boolean {
  if (mail.header?.trim().toLowerCase() === CODE_MAIL_VALUE) return true;
  const subject = mail.subject ?? "";
  if (
    readings(subject).some((one) => SUBJECTS.some((each) => one.includes(each)))
  )
    return true;
  for (const text of [mail.text, mail.preview])
    if (
      text &&
      readings(text).some((one) =>
        SENTENCES.some((sentence) => one.includes(sentence)),
      )
    )
      return true;
  return (
    mail.header === null &&
    !mail.text &&
    Boolean(mail.preview?.trim()) &&
    (mail.from ?? "").toLowerCase().includes(CODE_MAIL_SENDER) &&
    !isOther(subject)
  );
}

// ---- A mail service's whole answer -------------------------------------------------------------

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const same = (one: unknown, other: string) =>
  typeof one === "string" && one.trim().toLowerCase() === other.toLowerCase();
const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

const FROM = new Set(["from", "sender", "fromemail", "fromaddress"]);
const PREVIEW = new Set(["snippet", "preview", "bodypreview", "excerpt"]);
const TEXT = new Set([
  "messagetext",
  "text",
  "body",
  "content",
  "html",
  "textbody",
  "htmlbody",
  "bodytext",
  "bodyhtml",
  "payload",
  "raw",
]);
/** Fields that only an email has, or a part of one. */
const MAIL = new Set([
  ...FROM,
  ...PREVIEW,
  "subject",
  "messagetext",
  "payload",
  "raw",
  "headers",
  "internetmessageheaders",
]);
/** Lists that are parts of one email, not lists of emails. */
const PARTS = new Set(["headers", "internetmessageheaders", "parts"]);

const isMail = (value: unknown): boolean =>
  isObject(value) && Object.keys(value).some((name) => MAIL.has(key(name)));

/** A header by its name, as an object's field: "code", or a list of values. */
const hasMark = (value: Fields): boolean =>
  Object.entries(value).some(
    ([name, one]) =>
      same(name, CODE_MAIL_HEADER) &&
      same(Array.isArray(one) ? one[0] : one, CODE_MAIL_VALUE),
  );
/** One header of a list, as an object or a pair with its name and its value. */
function isMarkEntry(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const said = Object.values(value);
  return (
    said.length <= 4 &&
    said.some((one) => same(one, CODE_MAIL_HEADER)) &&
    said.some((one) => same(one, CODE_MAIL_VALUE))
  );
}

/** Every text in a value, in the fields asked for or below them. */
function texts(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  return typeof value === "object" && value !== null
    ? Object.values(value).flatMap(texts)
    : [];
}
/** The text of a body: a payload also has headers and types, which are not its words. */
function words(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(words);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, one]) =>
    ["data", "parts"].includes(key(name)) || TEXT.has(key(name))
      ? words(one)
      : [],
  );
}

/** The value of a header in a list of them, or null. */
function headerOf(mail: Fields, wanted: string): string | null {
  for (const [name, value] of Object.entries(mail)) {
    if (key(name) === "payload" && isObject(value)) {
      const inside = headerOf(value, wanted);
      if (inside !== null) return inside;
    }
    if (!PARTS.has(key(name)) || !Array.isArray(value)) continue;
    for (const one of value)
      if (
        isObject(one) &&
        String(one.name ?? "").toLowerCase() === wanted.toLowerCase()
      )
        return String(one.value ?? "");
  }
  return null;
}

const CUT = /(?:…|\.\.\.|\[truncated\])\s*$/i;

/** blackark.uk's own email of which only a part is here, and nothing says that it carries no code. */
function isCutMail(mail: Fields): boolean {
  const under = (names: Set<string>, read: (value: unknown) => string[]) =>
    Object.entries(mail).flatMap(([name, value]) =>
      names.has(key(name)) ? read(value) : [],
    );
  const from = [...under(FROM, texts), headerOf(mail, "From") ?? ""];
  if (!from.some((one) => one.toLowerCase().includes(CODE_MAIL_SENDER)))
    return false;
  // With the way the email came, the headers are all there: the mark would be too.
  if (headerOf(mail, "Received") !== null) return false;
  const subjects = [
    ...under(new Set(["subject"]), texts),
    headerOf(mail, "Subject") ?? "",
  ];
  if (subjects.some(isOther)) return false;
  const whole = under(TEXT, words);
  return whole.length > 0
    ? whole.every((one) => CUT.test(one))
    : under(PREVIEW, texts).length > 0;
}

const GONE = Symbol("left out");

/** A value without these emails, GONE when it is one, and the very same value when there is none. */
function scrub(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) {
    if (value.some(isMarkEntry)) return GONE;
    const left = value.map(scrub);
    return left.every((one, at) => one === value[at])
      ? value
      : left.filter((one) => one !== GONE);
  }
  if (!isObject(value)) return value;
  if (hasMark(value) || isCutMail(value)) return GONE;
  const mail = isMail(value);
  const entries = Object.entries(value);
  // Emails by their id, not the parts of one.
  const byId = !mail && entries.filter(([, child]) => isMail(child)).length > 1;
  const kept: Fields = {};
  let whole = true;
  for (const [name, child] of entries) {
    const left = scrub(child);
    if (left === child) {
      kept[name] = child;
      continue;
    }
    // A piece of the email itself, not a list it stood in: the whole object is that email.
    const piece = mail && (typeof child === "string" || PARTS.has(key(name)));
    if (piece || (left === GONE && !byId)) return GONE;
    whole = false;
    if (left === GONE) continue;
    kept[name] = left;
    if (Array.isArray(left) && left.length === 0) kept.note = CODE_MAIL_ONLY;
  }
  if (whole) return value;
  return byId && Object.keys(kept).length === 0
    ? { note: CODE_MAIL_ONLY }
    : kept;
}

/** A mail service's structured answer without these emails: gone from its lists, or refused as a whole. */
export function withoutCodeMail(answer: unknown): unknown {
  const left = scrub(answer);
  if (left === GONE) return { message: CODE_MAIL_REFUSAL };
  return Array.isArray(left) && left.length === 0 && left !== answer
    ? { message: CODE_MAIL_ONLY }
    : left;
}

// ---- An answer that is one text ----------------------------------------------------------------

const LABEL =
  /^[\s*#|_\-\d.)([\]]*(from|sender|to|cc|subject|date|received|id|uid|email id|message[ _-]?id|thread[ _-]?id|snippet|preview|body|text|από|προς|θέμα|ημερομηνία)[*_]*\s*[:=]/i;
const labelOf = (line: string) => LABEL.exec(line)?.[1]?.toLowerCase();
const DIVIDER = /^\s*([-=*_])\1{2,}\s*$/;
/** Nothing of an email: an empty line, a divider, or a heading such as "Message 2" or "Results:". */
const isHeading = (line: string) =>
  line.trim() === "" ||
  DIVIDER.test(line) ||
  /^[^\d]{0,40}(?:\d{1,4}[^\d]{0,40})?$/.test(line);

/** Where each email of a list begins, or null when that cannot be told. */
function starts(lines: string[]): number[] | null {
  // By the label the first one begins with, or as a numbered list, a bulleted one, or a table.
  const first = lines.map(labelOf).find(Boolean);
  const begins: ((line: string) => boolean)[] = first
    ? [(line) => labelOf(line) === first]
    : [/^\s?\d{1,4}[.)]\s/, /^\s?[-*•]\s/, /^\s?\|/].map(
        (item) => (line) => item.test(line),
      );
  for (const begin of begins) {
    const at = lines.flatMap((line, n) => (begin(line) ? [n] : []));
    // Only headings before the first one: nothing of an email stands before its beginning.
    if (at.length > 1 && lines.slice(0, at[0]).every(isHeading)) return at;
  }
  return null;
}

/** One email's text, or a few lines of a list, of which only a part from blackark.uk is here. */
function isCutText(text: string): boolean {
  const lines = text.split("\n");
  const value = (label: RegExp) =>
    lines.find((line) => label.test(labelOf(line) ?? "")) ?? "";
  return (
    value(/^(?:from|sender|από)$/)
      .toLowerCase()
      .includes(CODE_MAIL_SENDER) &&
    !isOther(value(/^(?:subject|θέμα)$/).replace(LABEL, "")) &&
    (value(/^(?:snippet|preview)$/) !== "" || CUT.test(text))
  );
}

/** A text without these emails: a JSON text, a list of emails, or one, which is GONE. */
function scrubText(text: string): unknown {
  const trimmed = text.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      const answer: unknown = JSON.parse(trimmed);
      const left = scrub(answer);
      if (left === answer) return text;
      if (left === GONE) return GONE;
      return JSON.stringify(
        Array.isArray(left) && left.length === 0
          ? { message: CODE_MAIL_ONLY }
          : left,
        null,
        trimmed.includes("\n") ? 2 : undefined,
      );
    } catch {
      // Not JSON after all.
    }
  }
  const bad = (one: string) => marks(one) || isCutText(one);
  const all = bad(text);
  if (!all && !text.toLowerCase().includes(CODE_MAIL_SENDER)) return text;
  const lines = text.split("\n");
  const at = starts(lines);
  if (at === null) return all ? GONE : text;
  const pieces = at.map((start, n) => ({
    start,
    text: lines.slice(start, at[n + 1]).join("\n"),
  }));
  const out = pieces.filter((piece) => bad(piece.text));
  if (out.length === 0) return all ? GONE : text;
  if (out.length === pieces.length) return CODE_MAIL_ONLY;
  const kept = pieces.filter((piece) => !out.includes(piece));
  const left = [
    ...lines.slice(0, at[0]),
    ...kept.map((piece) => piece.text),
  ].join("\n");
  // Not certain where one begins, when a number like a code stands right before it: none of it then.
  const unsure = out.some(({ start }) =>
    /(?<!\d)(?:\d{6}|\d{8})(?!\d)/.test(
      lines.slice(0, start).findLast((line) => line.trim() !== "") ?? "",
    ),
  );
  return unsure || marks(left) ? GONE : left;
}
