/**
 * BlackArk's own emails that carry a code (setting a new password, starting a trial). A code is for the
 * person who asked for it, so a digital employee's mail tools leave these emails out, in a search, a
 * list and a read alike (server/src/plugins). BlackArk's other emails are not touched.
 *
 * THE MARK. blackark.uk puts the header `X-Ark-Mail: code` on them, and each has one of these fixed
 * subjects and opening sentences. The subject is looked for inside the subject line, whoever sent it, so
 * a forwarded copy or a reply is left out too. The subjects and sentences are blackark.uk's
 * (infra/blackark-checkin and infra/checkin-worker), and shared/code-mail.test.ts keeps them the same.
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

/** What a digital employee is told about one it asked to open. */
export const CODE_MAIL_REFUSAL =
  "This email carries a code from BlackArk for the person only. Digital employees cannot open it: the person reads it in their own mailbox.";

/** How many more than a page a listing asks for, so one left out never leaves a gap. */
export const CODE_MAIL_SPARE = 10;

const plain = (text: string) =>
  text.normalize("NFC").replace(/\s+/g, " ").toLowerCase();
const SUBJECTS = CODE_MAIL_SUBJECTS.map(plain);
const MARKS = [
  ...SUBJECTS,
  ...CODE_MAIL_SENTENCES.map(plain),
  plain(`${CODE_MAIL_HEADER}: ${CODE_MAIL_VALUE}`),
];

/** Whether an email is one of these, by its subject and, where it can be read, the header's value. */
export function isCodeMail(mail: {
  subject?: string | null;
  header?: string | null;
}): boolean {
  if (mail.header?.trim().toLowerCase() === CODE_MAIL_VALUE) return true;
  const subject = plain(mail.subject ?? "");
  return SUBJECTS.some((one) => subject.includes(one));
}

function decoded(base64: string): string {
  try {
    const bytes = Uint8Array.from(
      atob(base64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/")),
      (char) => char.charCodeAt(0),
    );
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

/** Whether a text is, or holds, such an email: as written, as an encoded subject, or as base64. */
function marks(text: string): boolean {
  const has = (value: string) => {
    const one = plain(value);
    return MARKS.some((mark) => one.includes(mark));
  };
  if (has(text)) return true;
  if (
    text.length >= 24 &&
    /^[A-Za-z0-9+/_\s-]+={0,2}\s*$/.test(text) &&
    has(decoded(text))
  )
    return true;
  return [...text.matchAll(/=\?utf-8\?b\?([A-Za-z0-9+/=]+)\?=/gi)].some(
    (word) => has(decoded(word[1] as string)),
  );
}

const holds = (value: unknown): boolean =>
  typeof value === "string"
    ? marks(value)
    : value !== null &&
      typeof value === "object" &&
      Object.values(value).some(holds);

const GONE = Symbol("left out");
/** Lists that are parts of one email, not lists of emails. */
const PARTS = new Set(["headers", "internetMessageHeaders", "parts"]);

function scrub(value: unknown): unknown {
  if (!holds(value)) return value;
  if (Array.isArray(value)) return value.filter((one) => !holds(one));
  if (typeof value !== "object" || value === null) return GONE;
  const kept: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const left = PARTS.has(key) && holds(child) ? GONE : scrub(child);
    // A piece of the email itself, not a list it stood in: the whole object is that email.
    if (left === GONE) return GONE;
    kept[key] = left;
  }
  return kept;
}

/** A mail service's structured answer without these emails: gone from its lists, or refused as a whole. */
export function withoutCodeMail(answer: unknown): unknown {
  const left = scrub(answer);
  return left === GONE ? { message: CODE_MAIL_REFUSAL } : left;
}
