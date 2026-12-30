/**
 * How a support case opens by itself (#149).
 *
 * 1. THE APP'S HELP & SUPPORT (Amgad, 18 Nov: the only support channel). The app posts to
 *    blackark.uk/checkin/support/, which checks the install's BlackArk-signed trial profile or
 *    licence, looks up the customer's plan, and forwards the request here, to `POST /intake/app`,
 *    signed with INTAKE_SECRET (X-Ark-Time, X-Ark-Nonce, X-Ark-Signature over
 *    "<time>.<nonce>.<body>"), within 5 minutes, each nonce once. Mounted only when INTAKE_SECRET
 *    is set. The app's own request id makes a retry return the same case, so a request the app had
 *    to queue never opens two.
 * 2. THE SUPPORT ADDRESS. support@blackark.uk is an alias delivering to General@; the poller
 *    (`pollMailbox`, with the Microsoft Graph reader in mail.ts) takes only what was sent to support@.
 */
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { HIDDEN } from "./assistant-words";
import { appendAudit } from "./audit";
import { CUSTOMER_ID, type Extension } from "./board";
import type { Calendar } from "./business-hours";
import {
  addNote,
  findBySource,
  getCase,
  type Held,
  NOT_A_CHAT,
  openCase,
  reachOf,
  setReach,
  UNVERIFIED_CUSTOMER,
} from "./cases";
import { type ReplyMailer, replyHtml } from "./replies";
import type { Sql } from "./sql";

const WINDOW_SECONDS = 300;
const MAX_PER_CUSTOMER_PER_DAY = 20;
/**
 * All installs that are not activated yet share one customer id, so they share their own daily
 * ceiling: blackark.uk already limits each to 3 a day per install and per address; this stops a
 * flood of new installs from filling the board.
 */
const MAX_UNVERIFIED_PER_DAY = 50;
const EMAIL =
  /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/;
const MAX_BODY = 65_536;
const MAX_LOG_LINES = 200;

export function signIntake(
  secret: string,
  time: string,
  nonce: string,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(`${time}.${nonce}.${body}`)
    .digest("hex");
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

/**
 * A request blackark.uk signed with INTAKE_SECRET (X-Ark-Time, X-Ark-Nonce, X-Ark-Signature over
 * "<time>.<nonce>.<body>"), within 5 minutes, each nonce once. Gives back the parsed body, or the
 * refusal to send.
 */
export async function readSigned(
  db: Sql,
  request: Request,
  secret: string,
  now: number,
  /** A training package is larger than everything else (training.ts). */
  maxBody = MAX_BODY,
): Promise<{ json: unknown } | Response> {
  if (request.method !== "POST") return json(405, { error: "POST only." });
  if (Number(request.headers.get("content-length") ?? "0") > maxBody)
    return json(413, { error: "Too large." });
  const body = (await request.text()).slice(0, maxBody + 1);
  if (body.length > maxBody) return json(413, { error: "Too large." });
  const time = request.headers.get("x-ark-time") ?? "";
  const nonce = request.headers.get("x-ark-nonce") ?? "";
  const signature = Buffer.from(request.headers.get("x-ark-signature") ?? "");
  const expected = Buffer.from(signIntake(secret, time, nonce, body));
  if (
    !/^\d{1,12}$/.test(time) ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) ||
    signature.length !== expected.length ||
    !timingSafeEqual(signature, expected)
  ) {
    return json(403, { error: "Bad signature." });
  }
  if (Math.abs(now / 1000 - Number(time)) > WINDOW_SECONDS)
    return json(403, { error: "Stale request." });
  await db.run(
    "DELETE FROM intake_nonces WHERE at < ?",
    now - 2 * WINDOW_SECONDS * 1000,
  );
  const taken = await db.run(
    "INSERT OR IGNORE INTO intake_nonces (nonce, at) VALUES (?, ?)",
    nonce,
    now,
  );
  if (taken.changes === 0) return json(409, { error: "Already used." });
  try {
    return { json: JSON.parse(body) };
  } catch {
    return json(400, { error: "Not JSON." });
  }
}

/** What the customer chose to send besides their words: never conversations, mail, files or keys. */
export type Diagnostics = {
  appVersion: string;
  os: string;
  /** Recent warning and error lines, scrubbed on the customer's computer before they saw them. */
  logs: string[];
};

export type AppRequest = {
  /** The app's own id for this request (a UUID), the same on every retry. */
  requestId: string;
  customerId: string;
  installId: string;
  appVersion: string;
  language: "el" | "en";
  subject: string;
  message: string;
  urgent: boolean;
  /**
   * From blackark.uk's licences, which signed the forward: paid when an active licence exists.
   * "none" only for an install that is not activated yet, whose customer id is "unverified".
   */
  plan: "trial" | "paid" | "none";
  diagnostics: Diagnostics | null;
  /** Only on an unverified request: an address the person chose to give, not checked by anyone. */
  contactEmail: string | null;
  /**
   * Only on a signed request: the address the person signs in to ArkAgent with, taken from their
   * session by their own computer (15 Dec 2026). Where the acknowledgement and replies go.
   */
  replyEmail: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readDiagnostics(value: unknown): Diagnostics | null | "bad" {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return "bad";
  const body = value as Record<string, unknown>;
  const logs = body.logs;
  if (
    typeof body.appVersion !== "string" ||
    body.appVersion.length > 32 ||
    typeof body.os !== "string" ||
    body.os.length > 80 ||
    !Array.isArray(logs) ||
    logs.length > MAX_LOG_LINES ||
    logs.some((line) => typeof line !== "string" || line.length > 500)
  ) {
    return "bad";
  }
  return { appVersion: body.appVersion, os: body.os, logs: logs as string[] };
}

export function readAppRequest(value: unknown): AppRequest | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const text = (key: string, max: number) =>
    typeof body[key] === "string" &&
    (body[key] as string).trim().length > 0 &&
    (body[key] as string).length <= max
      ? (body[key] as string).trim()
      : null;
  const requestId = text("requestId", 36);
  const customerId = text("customerId", 80);
  const installId = text("installId", 64);
  const appVersion = text("appVersion", 32);
  const subject = text("subject", 200);
  const message = text("message", 8000);
  const language =
    body.language === "el" || body.language === "en" ? body.language : null;
  const plan =
    body.plan === "paid" || body.plan === "trial" || body.plan === "none"
      ? body.plan
      : null;
  const diagnostics = readDiagnostics(body.diagnostics);
  const unverified = customerId === UNVERIFIED_CUSTOMER;
  const contact = body.contactEmail;
  const contactEmail =
    typeof contact === "string" && contact.length <= 254 && EMAIL.test(contact)
      ? contact
      : null;
  const reply = body.replyEmail;
  const replyEmail =
    typeof reply === "string" && reply.length <= 254 && EMAIL.test(reply)
      ? reply
      : null;
  if (
    !requestId ||
    !UUID.test(requestId) ||
    !customerId ||
    !CUSTOMER_ID.test(customerId) ||
    !installId ||
    !appVersion ||
    !subject ||
    !message ||
    !language ||
    !plan ||
    // An unverified request is plan "none", and only it; it alone may carry a contact address.
    unverified !== (plan === "none") ||
    (contact !== undefined &&
      contact !== null &&
      (!unverified || !contactEmail)) ||
    // A signed request alone may carry the person's own address.
    (reply !== undefined && reply !== null && (unverified || !replyEmail)) ||
    typeof body.urgent !== "boolean" ||
    diagnostics === "bad"
  ) {
    return null;
  }
  return {
    requestId,
    customerId,
    installId,
    appVersion,
    language,
    subject,
    message,
    urgent: body.urgent,
    plan,
    diagnostics,
    contactEmail: unverified ? contactEmail : null,
    replyEmail: unverified ? null : replyEmail,
  };
}

/** "We received your case": in English, with the Greek below it for a Greek case. */
export function receivedNotice(input: {
  number: number;
  subject: string;
  language: "el" | "en";
}): { subject: string; text: string } {
  const en = [
    `We received your case #${input.number}: ${input.subject}`,
    "We answer within our support hours, by email and in ArkAgent, under Help & support. To add something, reply to this email.",
    "BlackArk Support",
  ].join("\n\n");
  const el = [
    `Λάβαμε το αίτημά σας #${input.number}: ${input.subject}`,
    "Απαντάμε μέσα στις ώρες υποστήριξης, με email και στο ArkAgent, στη Βοήθεια και υποστήριξη. Για να προσθέσετε κάτι, απαντήστε σε αυτό το email.",
    "BlackArk Support",
  ].join("\n\n");
  return {
    subject: `[Case #${input.number}] ${input.subject}`,
    text: input.language === "el" ? `${en}\n---\n${el}` : en,
  };
}

const DIAGNOSTICS =
  "Diagnostics the customer chose to send (scrubbed on their computer):";
const NOT_RECEIVED =
  "The 'we received your case' email to the customer could not be sent.";
const NOT_ANNOUNCED = "The new-case email to BlackArk could not be sent.";

/** What an intake note holds, without the lines the board puts above the customer's own words. */
export type IntakeNote =
  | {
      kind: "message";
      text: string;
      appVersion: string | null;
      /** False: the board could not match the sender to a customer. */
      confirmed: boolean;
    }
  | {
      kind: "diagnostics";
      appVersion: string;
      system: string;
      logLines: number;
    };

/**
 * Reads back a note that this file wrote (`intake:app`, `intake:mail`): the customer's words without
 * their address, their install and the message's id. Null for the board's own remarks. What does not
 * look as expected is given as a message, so that no word of a customer is ever lost.
 */
export function readIntakeNote(
  author: string,
  body: string,
): IntakeNote | null {
  if (body === NOT_RECEIVED || body === NOT_ANNOUNCED) return null;
  if (body.startsWith(`${DIAGNOSTICS}\n`)) {
    const [, appVersion, system, logs] = body.split("\n");
    return {
      kind: "diagnostics",
      appVersion: (appVersion ?? "").replace("App version: ", ""),
      system: (system ?? "").replace("System: ", ""),
      logLines: Number(logs?.match(/\((\d+)\):$/)?.[1] ?? 0),
    };
  }
  if (author === "intake:mail") {
    const confirmed = !body.startsWith("UNCONFIRMED SENDER: ");
    const mail = confirmed ? body : body.slice(body.indexOf("\n\n") + 2);
    const end = mail.startsWith("From: ") ? mail.indexOf("\n\n") : -1;
    return {
      kind: "message",
      text: end < 0 ? mail : mail.slice(end + 2),
      appVersion: null,
      confirmed,
    };
  }
  const head =
    /^(UNVERIFIED: [^\n]*\nContact email given: [^\n]*\n)?From install [^\n]{0,8} \(v([^\n]{1,32})\):\n/.exec(
      body,
    );
  return {
    kind: "message",
    text: body.slice(head?.[0].length ?? 0),
    appVersion: head?.[2] ?? null,
    confirmed: !body.startsWith("UNVERIFIED: "),
  };
}

/** `POST /intake/app`: a signed request forwarded by blackark.uk opens one in-app case. */
/**
 * The email that tells BlackArk a case came in from the app (Amgad's test, 15 Dec 2026: a case opened
 * in the app was found only by opening the board). To General@, in English, with the number, the
 * customer, the subject and the message. Mail to support@ needs none: it is in General@ already.
 */
export function newCaseNotice(input: {
  number: number;
  customerId: string;
  plan: AppRequest["plan"];
  urgent: boolean;
  subject: string;
  message: string;
  appVersion: string;
}): { subject: string; text: string } {
  return {
    subject: `New support case #${input.number}${input.urgent ? " (urgent)" : ""}: ${input.subject}`,
    text: [
      `A new support case came in from the ArkAgent app: #${input.number}${input.urgent ? ", marked urgent" : ""}.`,
      `Customer: ${input.customerId} (${input.plan === "none" ? "not activated, unverified" : input.plan}), app ${input.appVersion}.`,
      `Subject: ${input.subject}`,
      input.message,
      "Answer it on the Control Board, under Cases.",
    ].join("\n\n"),
  };
}

export function appIntake(
  db: Sql,
  options: {
    secret: string;
    now?: () => number;
    calendar?: Calendar;
    /** Sends the new-case email; null or absent while the board may not send mail. */
    mailer?: ReplyMailer | null;
    /** Where it goes: General@blackark.uk. */
    notify?: string | null;
  },
): Extension {
  const now = options.now ?? Date.now;
  return {
    async handle() {
      return null;
    },
    async handlePublic(request, url) {
      if (url.pathname !== "/intake/app") return null;
      const signed = await readSigned(db, request, options.secret, now());
      if (signed instanceof Response) return signed;
      const parsed = signed.json;
      const input = readAppRequest(parsed);
      if (!input) return json(400, { error: "Not a support request." });
      const already = await findBySource(db, `app:${input.requestId}`);
      if (already) {
        if (already.customer_id !== input.customerId)
          return json(409, { error: "Already used." });
        return json(200, { case: already.number });
      }
      const today =
        (
          await db.first<{ n: number }>(
            `SELECT COUNT(*) AS n FROM cases WHERE customer_id = ? AND channel = 'in-app' AND ${NOT_A_CHAT} AND created_at >= ?`,
            input.customerId,
            new Date(now() - 86_400_000).toISOString(),
          )
        )?.n ?? 0;
      if (
        today >=
        (input.plan === "none"
          ? MAX_UNVERIFIED_PER_DAY
          : MAX_PER_CUSTOMER_PER_DAY)
      )
        return json(429, { error: "Too many today." });
      const from = `From install ${input.installId.slice(0, 8)} (v${input.appVersion}):`;
      const made = await openCase(
        db,
        {
          customerId: input.customerId,
          channel: "in-app",
          language: input.language,
          priority: input.urgent ? "urgent" : "normal",
          // The cases table takes trial or paid; "none" shows from the unverified customer id.
          plan: input.plan === "none" ? "trial" : input.plan,
          subject: input.subject,
          note:
            input.plan === "none"
              ? [
                  "UNVERIFIED: sent before this install was activated. No BlackArk proof says whose install it is.",
                  `Contact email given: ${input.contactEmail ?? "none"}${input.contactEmail ? " (not checked)" : ""}`,
                  from,
                  input.message,
                ].join("\n")
              : `${from}\n${input.message}`,
          sourceRef: `app:${input.requestId}`,
        },
        "intake:app",
        now(),
        options.calendar,
      );
      // So BlackArk's replies reach this install (and the address given before activation).
      await setReach(db, made.number, {
        installId: input.installId,
        email: input.contactEmail ?? input.replyEmail,
      });
      if (input.diagnostics) {
        const d = input.diagnostics;
        await addNote(
          db,
          made.number,
          "intake:app",
          [
            DIAGNOSTICS,
            `App version: ${d.appVersion}`,
            `System: ${d.os}`,
            `Recent warnings and errors (${d.logs.length}):`,
            ...d.logs,
          ].join("\n"),
          now(),
        );
      }
      await appendAudit(
        db,
        {
          actor: "intake:app",
          action: "case.create",
          target: `case:${made.number}`,
          outcome: "ok",
          detail: `customer ${input.customerId}, ${input.plan}${input.urgent ? ", urgent" : ""}${input.diagnostics ? ", diagnostics" : ""}`,
        },
        now(),
      );
      const reachEmail = input.contactEmail ?? input.replyEmail;
      if (options.mailer && reachEmail) {
        const received = receivedNotice({
          number: made.number,
          subject: input.subject,
          language: input.language,
        });
        try {
          await options.mailer.send({
            to: reachEmail,
            subject: received.subject,
            text: received.text,
            html: replyHtml(received.text, input.language, received.subject),
            language: input.language,
            caseNumber: made.number,
          });
        } catch {
          await addNote(db, made.number, "intake:app", NOT_RECEIVED, now());
        }
      }
      if (options.mailer && options.notify) {
        const notice = newCaseNotice({ number: made.number, ...input });
        try {
          await options.mailer.send({
            to: options.notify,
            subject: notice.subject,
            text: notice.text,
            html: replyHtml(notice.text, "en", notice.subject),
            language: "en",
            caseNumber: made.number,
          });
        } catch {
          // The case is open whatever happens to the email; the board lists it either way.
          await addNote(db, made.number, "intake:app", NOT_ANNOUNCED, now());
        }
      }
      return json(201, { case: made.number });
    },
  };
}

// ---- The support mailbox -----------------------------------------------------------------------

export type MailMessage = {
  /** The Message-ID header, without the angle brackets. */
  id: string;
  inReplyTo?: string;
  /** The sender's address, from the mail system's own field; null when that holds none. */
  from: string | null;
  /** The name shown with it, for staff to read. */
  fromName?: string;
  /** The To and Cc addresses, lower-case. */
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  /** What the mail system found of the address it shows (mail.ts); absent: nothing clear. */
  check?: "passed" | "failed";
};

/**
 * A mailbox: `graphMailbox` in mail.ts (General@ through Microsoft Graph, only what was sent to support@), or the
 * in-memory stand-in below. `unseen` gives the messages not taken yet, read or not (a person may have
 * opened one in Outlook first: live, 24 Nov), asking `taken` by Message-ID so ones already taken do
 * not fill the run; it must not mark anything read. `markSeen` marks one message read.
 */
export interface MailSource {
  unseen(taken?: (id: string) => Promise<boolean>): Promise<MailMessage[]>;
  markSeen(id: string): Promise<void>;
}

/** Whether the board already took this Message-ID, as a case or as a note on one. */
export async function alreadyTaken(db: Sql, id: string): Promise<boolean> {
  return (
    (await findBySource(db, `mail:${id}`)) !== null ||
    (await db.first(
      "SELECT 1 AS found FROM case_notes WHERE instr(body, ?) > 0",
      `Message-ID: ${id}\n`,
    )) !== null
  );
}

export const SUPPORT_ADDRESS = "support@blackark.uk";

/** Whether a message was sent to the support address (To or Cc), not merely to General@. */
export function sentToSupport(
  message: Pick<MailMessage, "to" | "cc">,
  address = SUPPORT_ADDRESS,
): boolean {
  const want = address.toLowerCase();
  return [...message.to, ...message.cc].some(
    (one) => one.toLowerCase() === want,
  );
}

/** An address, whole, or null when it is not a well-formed one. */
export function mailAddress(text: unknown): string | null {
  const address = typeof text === "string" ? text.trim() : "";
  return address.length <= 254 && EMAIL.test(address) ? address : null;
}

/** The sender as staff read it. The name is shortened and holds no brackets; the address is whole. */
function shownSender(address: string | null, name = ""): string {
  const words = [
    ...name
      .replace(HIDDEN, " ")
      .replace(/[\s<>]+/g, " ")
      .trim(),
  ]
    .slice(0, 100)
    .join("");
  if (!address) return `${words} (no usable address)`.trim();
  return words && words !== address ? `${words} <${address}>` : address;
}

const CASE_TAG = /\[(?:Case|Υπόθεση) #(\d{1,9})\]/i;

/**
 * The addresses this board knows for a customer (security review of v0.1.54, F8): the one their
 * 24/7 support order was bought with, and the administrator's in the team their app last sent.
 */
export async function knownAddresses(
  db: Sql,
  customerId: string,
): Promise<Set<string>> {
  const found = new Set<string>();
  const orders = await db.all<{ email: string | null }>(
    "SELECT email FROM support_orders WHERE customer_id = ?",
    customerId,
  );
  for (const row of orders)
    if (row.email) found.add(row.email.trim().toLowerCase());
  const team = await db.first<{ members: string }>(
    "SELECT members FROM customer_teams WHERE customer_id = ?",
    customerId,
  );
  try {
    for (const member of JSON.parse(team?.members ?? "[]") as {
      email?: unknown;
      role?: unknown;
    }[])
      if (member.role === "admin" && typeof member.email === "string")
        found.add(member.email.trim().toLowerCase());
  } catch {}
  return found;
}

/** What staff see first on a note or case whose sender the board could not match. */
export const UNCONFIRMED_SENDER =
  "UNCONFIRMED SENDER: this address is not one the board knows for this customer. Check who it is before replying with any customer details.";
/** The same, when the mail system's own check of the sender failed, whatever address it shows. */
export const FAILED_SENDER =
  "UNCONFIRMED SENDER: the mail system's check says that this message does not come from the address it shows. Check who it is before replying with any customer details.";
const CUSTOMER_TAG = /\[customer:([A-Za-z0-9][A-Za-z0-9_-]{1,79})\]/;

/**
 * Reads the mailbox once: a reply (In-Reply-To a message we know, or "[Case #N]" in the subject)
 * becomes a note on that case; anything else opens a case, channel email. The customer id comes
 * from "[customer:<id>]" in the subject when present, otherwise "unmatched" for a person to set.
 * With each message is kept whether it comes from the case's own address (the one that opened it, or
 * that the board knows for its customer) and clearly passed the mail system's check, or why not: the
 * support assistant is given only those that did. Staff see every one.
 * Each message is taken once (its Message-ID), read or not, then marked read. A message not sent to
 * the support address is left alone, as it was, even if the mailbox handed it over.
 */
export async function pollMailbox(
  db: Sql,
  mailbox: MailSource,
  now: number,
  options: { supportAddress?: string; calendar?: Calendar } = {},
): Promise<number[]> {
  const touched: number[] = [];
  for (const message of await mailbox.unseen((id) => alreadyTaken(db, id))) {
    if (!sentToSupport(message, options.supportAddress)) continue;
    const ref = `mail:${message.id}`;
    if (await alreadyTaken(db, message.id)) {
      await mailbox.markSeen(message.id);
      continue;
    }
    const from = mailAddress(message.from);
    const body =
      `From: ${shownSender(from, message.fromName)}\nMessage-ID: ${message.id}\nSubject: ${message.subject}\n\n${message.text}`.slice(
        0,
        8000,
      );
    const tagged = message.subject.match(CASE_TAG);
    const repliedTo = message.inReplyTo
      ? await findBySource(db, `mail:${message.inReplyTo}`)
      : null;
    const existing =
      repliedTo ?? (tagged ? await getCase(db, Number(tagged[1])) : null);
    const failed = message.check === "failed";
    const sender = failed ? null : (from?.toLowerCase() ?? null);
    // For the assistant only a clear pass counts. Staff are warned of a clear failure only, so genuine
    // mail from a domain that is not well set up looks as it did.
    const held = (own: boolean): Held | null =>
      failed
        ? "check-failed"
        : !own
          ? "other-address"
          : message.check === "passed"
            ? null
            : "check-unclear";
    const warning = failed ? FAILED_SENDER : UNCONFIRMED_SENDER;
    if (existing) {
      // A reply to the board's own mail is threaded by Message-ID; a subject tag anybody can write.
      const reach = await reachOf(db, existing.number);
      const known = await knownAddresses(db, existing.customer_id);
      if (reach?.email) known.add(reach.email.toLowerCase());
      const confirmed = sender !== null && known.has(sender);
      await addNote(
        db,
        existing.number,
        "intake:mail",
        confirmed ? body : `${warning}\n\n${body}`.slice(0, 8000),
        now,
        { held: held(confirmed) },
      );
      await appendAudit(
        db,
        {
          actor: "intake:mail",
          action: "case.note",
          target: `case:${existing.number}`,
          outcome: "ok",
          ...(confirmed ? {} : { detail: "sender not confirmed" }),
        },
        now,
      );
      touched.push(existing.number);
    } else {
      // A customer tag is believed only from an address the board knows for that customer.
      const named = message.subject.match(CUSTOMER_TAG)?.[1] ?? null;
      const trusted =
        named !== null &&
        sender !== null &&
        (await knownAddresses(db, named)).has(sender);
      const customerId = trusted ? (named as string) : "unmatched";
      const made = await openCase(
        db,
        {
          customerId,
          channel: "email",
          language: /[Ͱ-Ͽ]/.test(`${message.subject} ${message.text}`)
            ? "el"
            : "en",
          priority: "normal",
          // Mail carries no signed plan; a person changes the urgency if the customer pays.
          plan: "trial",
          subject: message.subject.slice(0, 200) || "(no subject)",
          note:
            (named !== null && !trusted) || failed
              ? `${warning}${named === null ? "" : ` It names customer ${named}.`}\n\n${body}`.slice(
                  0,
                  8000,
                )
              : body,
          mail: { held: held(sender !== null) },
          sourceRef: ref,
        },
        "intake:mail",
        now,
        options.calendar,
      );
      await appendAudit(
        db,
        {
          actor: "intake:mail",
          action: "case.create",
          target: `case:${made.number}`,
          outcome: "ok",
          detail: `customer ${customerId}${failed ? ", sender not confirmed" : ""}`,
        },
        now,
      );
      if (from) await setReach(db, made.number, { email: from });
      touched.push(made.number);
    }
    await mailbox.markSeen(message.id);
  }
  return touched;
}

/** A mailbox in memory, for the tests and the design. */
export function standInMailbox(
  messages: MailMessage[],
): MailSource & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    async unseen() {
      return messages.filter((message) => !seen.includes(message.id));
    },
    async markSeen(id) {
      seen.push(id);
    },
  };
}
