/**
 * Live support chat (Amgad, 19 and 25 Dec 2026): a customer with 24/7 Priority Support writes to
 * BlackArk inside the app. The first message gets one fixed, automatic reply, which offers a person;
 * from then on only people at BlackArk answer, on the Live chat page. No bot has a way in.
 *
 * - `POST /intake/chat` (signed by blackark.uk, which checks that 24/7 support is paid): a message
 *   from the app, or a look at the chat. A chat belongs to one install, one customer id and one
 *   person of it; nobody else's chat ever comes back. The app's message id makes a repeat change
 *   nothing.
 * - The automatic reply says what it is and that nobody has read the message. Only a yes brings a person
 *   ("Talk to a person" in the app writes one for the customer). Anything else gets a short note that
 *   says so again, so nobody waits for an answer that is not coming.
 * - After a yes the chat is urgent and due within the hour, and BlackArk is emailed. The email is tried
 *   again until it goes out, and a reminder follows before the hour is up. A new chat starts only while
 *   the board can send that email.
 * - Staff answer, take over, note and close on the chat's page. A live chat is no support case and is
 *   never among them (Amgad, 30 Dec 2026). Inside, it keeps a record in the table of cases, for its hour,
 *   owner, notes and replies: the app knows from that number that a person has the chat.
 * - Reading a chat always works, and so does writing to the person who has it: the off switch or an
 *   ended plan stop only new chats.
 *
 * The words are the customer's: shown as text, never as HTML, and never in the audit log.
 */
import { appendAudit } from "./audit";
import {
  type Context,
  CUSTOMER_ID,
  type Extension,
  redirect,
  respond,
} from "./board";
import {
  addNote,
  assignable,
  changeCase,
  findBySource,
  getCase,
  type Note,
  notes,
  UNVERIFIED_CUSTOMER,
} from "./cases";
import { type Html, html } from "./html";
import { type Lang, t, when } from "./i18n";
import { json, readSigned } from "./intake";
import * as pages from "./pages";
import { type ReplyMailer, repliesOf, replyHtml, replyToCase } from "./replies";
import { can } from "./roles";
import type { Sql } from "./sql";
import type { TimelineEvent } from "./summary";

export const MAX_MESSAGE = 4000;
/** Customer messages in one chat within ten minutes. */
const MAX_BURST = 20;
const BURST_MS = 10 * 60 * 1000;
/** New chats an install may open in a day, and a customer, whatever install ids it names. */
const MAX_CHATS_PER_DAY = 5;
const MAX_CUSTOMER_CHATS_PER_DAY = 30;
const MAX_CUSTOMER_MESSAGES_PER_HOUR = 200;
const HOUR_MS = 60 * 60 * 1000;
/** What 24/7 Priority Support promises, counted from the customer's unanswered message. */
const RESPONSE_MS = HOUR_MS;
/** BlackArk is reminded of a customer who waits for a person this long before the hour is up. */
const REMIND_BEFORE_MS = 15 * 60 * 1000;
/** And every hour after, until a person has answered. */
const REMIND_EVERY_MS = HOUR_MS;
/** When one reminder goes out, the others that are this old go with it, so many chats are few emails. */
const REMIND_TOGETHER_MS = 30 * 60 * 1000;
/** An email that has not gone out for this long is shown on the page. */
const LATE_MS = 10 * 60 * 1000;
const MAX_SHOWN = 200;
const DAY_MS = 86_400_000;
const QUIET_CLOSE_MS = 7 * DAY_MS;
/** As the privacy notice says of support requests: 1 week after they are closed. */
const KEEP_CLOSED_MS = 7 * DAY_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PERSON = /^[0-9a-f]{32,64}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;

export type Chat = {
  id: number;
  install_id: string;
  customer_id: string;
  person: string;
  language: "el" | "en";
  plan: "trial" | "paid";
  app_version: string;
  status: "open" | "closed";
  /** 1 while the customer waits for a person's answer. */
  waiting: number;
  case_number: number | null;
  created_at: string;
  updated_at: string;
};

export type Message = {
  id: number;
  chat_id: number;
  at: string;
  sender: "customer";
  author: string;
  body: string;
};

export const messagesOf = (sql: Sql, chat: number): Promise<Message[]> =>
  sql
    .all<Message>(
      "SELECT id, chat_id, at, sender, author, body FROM chat_messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?",
      chat,
      MAX_SHOWN,
    )
    .then((rows) => rows.reverse());

/**
 * The reply to a new chat's first message. Only what blackark.uk says and where; Legal confirms the
 * words before the chat opens. Not kept: it is the same for everybody, and shown after that message.
 */
const AUTOMATIC = {
  en: `Thank you for writing to BlackArk. This is an automatic reply, and nobody has read your message yet.

You may find the answer here:
• ArkAgent, prices, and questions and answers: https://blackark.uk/product-arkagent.html
• The newest version: https://blackark.uk/get/
• Refunds: https://blackark.uk/refund.html

Would you like to talk to a person at BlackArk? Select "Talk to a person", or answer yes. A person then answers you here within 1 hour.`,
  el: `Ευχαριστούμε που γράψατε στην BlackArk. Αυτή είναι μια αυτόματη απάντηση και κανείς δεν έχει διαβάσει ακόμη το μήνυμά σας.

Ίσως βρείτε την απάντηση εδώ:
• ArkAgent, τιμές και συχνές ερωτήσεις: https://blackark.uk/el/product-arkagent.html
• Η νεότερη έκδοση: https://blackark.uk/el/get/
• Επιστροφές χρημάτων: https://blackark.uk/el/refund.html

Θέλετε να μιλήσετε με άνθρωπο της BlackArk; Επιλέξτε «Μιλήστε με άνθρωπο» ή απαντήστε ναι. Τότε σας απαντά εδώ άνθρωπος μέσα σε 1 ώρα.`,
} as const;

/** What follows any later message that is not a yes. */
const REMINDER = {
  en: 'This is an automatic reply. Nobody has read your messages yet. To talk to a person at BlackArk, select "Talk to a person" or answer yes.',
  el: "Αυτή είναι μια αυτόματη απάντηση. Κανείς δεν έχει διαβάσει ακόμη τα μηνύματά σας. Για να μιλήσετε με άνθρωπο της BlackArk, επιλέξτε «Μιλήστε με άνθρωπο» ή απαντήστε ναι.",
} as const;

/** Whether a message is a yes to a person: it starts with yes, or asks for one. */
export function saysYes(text: string): boolean {
  const plain = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("’", "'")
    .trim();
  if (/^(yes|yeah|yep|ναι|nai)(?!\p{L})/u.test(plain)) return true;
  if (/^(a )?(person|human|ανθρωπος?)[.!]*$/u.test(plain)) return true;
  if (/(?<!\p{L})(no|not|don'?t|δεν|οχι|μην?)(?!\p{L})/u.test(plain))
    return false;
  return /\b(talk|speak) (to|with) (a |an )?(real )?(person|human|someone|somebody)\b|μιλησ\p{L}* (με|σε) (εναν? )?ανθρωπο/u.test(
    plain,
  );
}

/**
 * Where a chat is on the board, and its name in the audit log: its number, from the one series that all
 * support requests share (Amgad, 30 Dec 2026). It gets the number when the customer asks for a person;
 * the app shows the same one. Until then it has none, only this address.
 */
const placeOf = (chat: Pick<Chat, "id" | "case_number">) =>
  chat.case_number ? String(chat.case_number) : `auto-${chat.id}`;

/** The author of the message that asked for a person; the others are "customer". */
const ASKS = "asks";
/** The customer said yes, so a person has the chat or is about to. */
const ASKED = `EXISTS (SELECT 1 FROM chat_messages WHERE chat_id = chats.id AND author = '${ASKS}')`;

/** The customer's messages with the automatic words after each one that no person was to read. */
function withAutomatic(
  chat: Chat,
  messages: Message[],
): Array<Message & { automatic: boolean }> {
  const yes = messages.findIndex((one) => one.author === ASKS);
  const alone = yes >= 0 ? yes : chat.case_number ? 0 : messages.length;
  return messages.flatMap((one, index) => {
    const own = { ...one, automatic: false };
    if (index >= alone) return [own];
    const words = index === 0 ? AUTOMATIC : REMINDER;
    return [own, { ...one, body: words[chat.language], automatic: true }];
  });
}

const getChat = (sql: Sql, id: number) =>
  sql.first<Chat>("SELECT * FROM chats WHERE id = ?", id);

// ---- What the app sends ------------------------------------------------------------------------

type Asked = {
  customerId: string;
  installId: string;
  person: string;
  language: "el" | "en";
  plan: Chat["plan"];
  appVersion: string;
  /** Whether this customer may start a chat: 24/7 support is paid, and the chat is open. */
  open: boolean;
  /** Null: only a look at the chat. */
  message: { id: string; text: string } | null;
};

export function readChat(value: unknown): Asked | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const { customerId, installId, person, language, plan, appVersion } = body;
  if (
    typeof customerId !== "string" ||
    !CUSTOMER_ID.test(customerId) ||
    typeof installId !== "string" ||
    !UUID.test(installId) ||
    typeof person !== "string" ||
    !PERSON.test(person) ||
    (language !== "el" && language !== "en") ||
    (plan !== "trial" && plan !== "paid") ||
    customerId === UNVERIFIED_CUSTOMER ||
    typeof appVersion !== "string" ||
    !VERSION.test(appVersion) ||
    typeof body.open !== "boolean"
  )
    return null;
  let message: Asked["message"] = null;
  if (body.message !== null && body.message !== undefined) {
    const { id, text } = body.message as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      !UUID.test(id) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > MAX_MESSAGE
    )
      return null;
    message = { id, text: text.trim() };
  }
  return {
    customerId,
    installId,
    person,
    language,
    plan,
    appVersion,
    open: body.open,
    message,
  };
}

/** The person's newest chat: the open one, or the last closed one, so its end can still be read. */
const chatOf = (sql: Sql, asked: Asked) =>
  sql.first<Chat>(
    "SELECT * FROM chats WHERE install_id = ? AND customer_id = ? AND person = ? ORDER BY id DESC LIMIT 1",
    asked.installId,
    asked.customerId,
    asked.person,
  );

/** `tell`: this message is new, so whoever answers the chat hears of it. */
type Taken = { chat: Chat; tell: boolean } | "busy" | "closed";

/** Keeps one customer message, once; opens a chat when there is none open. */
async function takeMessage(
  sql: Sql,
  asked: Asked & { message: { id: string; text: string } },
  now: number,
  again = false,
): Promise<Taken> {
  const at = new Date(now).toISOString();
  // The same message again (the app heard no answer the first time): it is where it was.
  const before = await sql.first<Chat>(
    `SELECT c.* FROM chats c JOIN chat_messages m ON m.chat_id = c.id
      WHERE m.client_id = ? AND c.install_id = ? AND c.customer_id = ? AND c.person = ?`,
    asked.message.id,
    asked.installId,
    asked.customerId,
    asked.person,
  );
  if (before) return { chat: before, tell: false };
  let chat = await chatOf(sql, asked);
  // Its case is closed: the chat ended with it, and this message starts a new one. A solved case
  // opens again instead (below).
  if (chat?.status === "open" && chat.case_number !== null) {
    if ((await getCase(sql, chat.case_number))?.status === "closed") {
      await sql.run("UPDATE chats SET status = 'closed' WHERE id = ?", chat.id);
      chat = { ...chat, status: "closed" };
    }
  }
  // While no new chat may start, only one that a person has goes on.
  if (!asked.open && !(chat?.status === "open" && chat.case_number !== null))
    return "closed";
  if (!chat || chat.status === "closed") {
    const since = new Date(now - DAY_MS).toISOString();
    // Counted and opened in one statement, so two at once cannot both be the last allowed; the
    // unique index keeps one open chat per person.
    await sql.run(
      `INSERT OR IGNORE INTO chats (install_id, customer_id, person, language, plan, app_version, status, waiting, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?
        WHERE (SELECT COUNT(*) FROM chats WHERE install_id = ? AND created_at > ?) < ?
          AND (SELECT COUNT(*) FROM chats WHERE customer_id = ? AND created_at > ?) < ?`,
      asked.installId,
      asked.customerId,
      asked.person,
      asked.language,
      asked.plan,
      asked.appVersion,
      at,
      at,
      asked.installId,
      since,
      MAX_CHATS_PER_DAY,
      asked.customerId,
      since,
      MAX_CUSTOMER_CHATS_PER_DAY,
    );
    chat = await chatOf(sql, asked);
    if (!chat || chat.status === "closed") return "busy";
  }
  // Kept only in a chat that is still open, and the chat waits from the same moment: an answer or a
  // close that lands in between never hides a customer's message.
  const id = chat.id;
  const taken = `EXISTS (SELECT 1 FROM chat_messages WHERE chat_id = ? AND client_id = ? AND at = ?)`;
  const mine: [number, string, string] = [id, asked.message.id, at];
  // The person who has the chat hears of the first message since their answer: a note, an email,
  // and the case is open and due again.
  const again247 = `SELECT case_number FROM chats WHERE id = ? AND status = 'open' AND waiting = 0`;
  const news = "The customer wrote again.";
  await sql.batch([
    [
      `INSERT OR IGNORE INTO chat_messages (chat_id, client_id, at, sender, author, body)
       SELECT id, ?, ?, 'customer',
              CASE WHEN ? AND EXISTS (SELECT 1 FROM chat_messages WHERE chat_id = chats.id) THEN '${ASKS}' ELSE 'customer' END,
              ? FROM chats WHERE id = ? AND status = 'open'
          AND (SELECT COUNT(*) FROM chat_messages WHERE chat_id = ? AND sender = 'customer' AND at > ?) < ?
          AND (SELECT COUNT(*) FROM chat_messages m JOIN chats c ON c.id = m.chat_id
                WHERE c.customer_id = ? AND m.sender = 'customer' AND m.at > ?) < ?`,
      asked.message.id,
      at,
      saysYes(asked.message.text) ? 1 : 0,
      asked.message.text,
      id,
      id,
      new Date(now - BURST_MS).toISOString(),
      MAX_BURST,
      asked.customerId,
      new Date(now - HOUR_MS).toISOString(),
      MAX_CUSTOMER_MESSAGES_PER_HOUR,
    ],
    [
      `INSERT OR REPLACE INTO chat_alerts (chat_id, at, why)
       SELECT id, ?, ? FROM chats WHERE id = ? AND waiting = 0 AND case_number IS NOT NULL AND ${taken}`,
      at,
      news,
      id,
      ...mine,
    ],
    [
      `INSERT INTO case_notes (case_number, at, author, body)
       SELECT number, ?, 'live-chat', ? FROM cases WHERE number = (${again247}) AND ${taken}`,
      at,
      news,
      id,
      ...mine,
    ],
    [
      `UPDATE cases SET sla_due_at = ? WHERE number = (${again247}) AND ${taken}`,
      new Date(now + RESPONSE_MS).toISOString(),
      id,
      ...mine,
    ],
    [
      `UPDATE cases SET status = 'open', updated_at = ?
        WHERE number = (SELECT case_number FROM chats WHERE id = ?) AND status IN ('waiting', 'solved', 'closed') AND ${taken}`,
      at,
      id,
      ...mine,
    ],
    [
      `UPDATE chats SET waiting = (case_number IS NOT NULL), updated_at = ?, language = ?, plan = ?, app_version = ?
        WHERE id = ? AND ${taken}`,
      at,
      asked.language,
      asked.plan,
      asked.appVersion,
      id,
      ...mine,
    ],
  ]);
  const kept = await sql.first(
    "SELECT 1 FROM chat_messages WHERE chat_id = ? AND client_id = ?",
    chat.id,
    asked.message.id,
  );
  const latest = await getChat(sql, chat.id);
  if (!kept)
    // Closed just now: the message opens a new chat. Otherwise a limit was reached.
    return latest?.status !== "open" && !again
      ? takeMessage(sql, asked, now, true)
      : "busy";
  return { chat: latest ?? chat, tell: true };
}

/** The chat as the app shows it: never a staff name, a note, or anybody else's words. */
async function forApp(
  sql: Sql,
  chat: Chat | null,
  /** Whether a new chat may start. */
  open: boolean,
) {
  const shown = chat ? await messagesOf(sql, chat.id) : [];
  // A closed case ends its chat at once, not only at night: the next message is a new chat.
  const over =
    chat !== null &&
    (chat.status === "closed" ||
      (chat.case_number !== null &&
        (await getCase(sql, chat.case_number))?.status === "closed"));
  const messages = (chat ? withAutomatic(chat, shown) : []).map((one) => ({
    id: `${one.automatic ? "a" : "m"}${one.id}`,
    at: one.at,
    from: one.automatic ? "blackark" : "customer",
    text: one.body,
  }));
  // Once it is a case, BlackArk's replies to the case are read here too.
  if (chat?.case_number)
    for (const reply of await repliesOf(sql, chat.case_number))
      messages.push({
        id: `r${reply.id}`,
        at: reply.at,
        from: "blackark",
        text: reply.body,
      });
  messages.sort((a, b) => a.at.localeCompare(b.at));
  return {
    chat: chat
      ? {
          id: chat.id,
          status: over ? "closed" : "open",
          case: chat.case_number,
        }
      : null,
    // A person who has the chat can always be written to.
    canWrite: open || (chat !== null && !over && chat.case_number !== null),
    messages: messages.slice(-MAX_SHOWN),
  };
}

// ---- Keeping ----------------------------------------------------------------------------------

/**
 * Nightly: an answered chat that is quiet for a week is over, so its record is solved and the chat
 * closed; both go on again if the customer writes before that. A chat is deleted a week after it ended;
 * its record keeps BlackArk's answers and notes, which the database does not let go (store.ts). One with
 * a message that nobody answered is never closed here. One that stayed with the automatic reply is
 * deleted after a quiet week.
 */
export async function sweepChats(sql: Sql, now: number): Promise<void> {
  const at = new Date(now).toISOString();
  const old = new Date(now - KEEP_CLOSED_MS).toISOString();
  const quiet = `SELECT case_number FROM chats WHERE status = 'open' AND waiting = 0 AND updated_at < ?`;
  const gone = `SELECT id FROM chats WHERE status = 'closed' AND updated_at < ? AND NOT EXISTS (
    SELECT 1 FROM cases WHERE number = chats.case_number
      AND (status NOT IN ('solved', 'closed') OR updated_at >= ?))`;
  const since = new Date(now - QUIET_CLOSE_MS).toISOString();
  await sql.batch([
    [
      `INSERT INTO case_notes (case_number, at, author, body)
       SELECT number, ?, 'live-chat', 'Solved by itself: answered, and quiet for a week.' FROM cases
        WHERE status = 'waiting' AND number IN (${quiet})`,
      at,
      since,
    ],
    [
      `UPDATE cases SET status = 'solved', updated_at = ? WHERE status = 'waiting' AND number IN (${quiet})`,
      at,
      since,
    ],
    [
      `UPDATE chats SET status = 'closed' WHERE status = 'open' AND waiting = 0
          AND EXISTS (SELECT 1 FROM cases WHERE number = chats.case_number AND status IN ('solved', 'closed'))`,
    ],
    [
      `UPDATE chats SET status = 'closed' WHERE status = 'open' AND case_number IS NULL AND updated_at < ? AND NOT ${ASKED}`,
      since,
    ],
    [`DELETE FROM chat_alerts WHERE chat_id IN (${gone})`, old, old],
    [`DELETE FROM chat_messages WHERE chat_id IN (${gone})`, old, old],
    [`DELETE FROM chats WHERE id IN (${gone})`, old, old],
  ]);
}

/** 1 when a customer wrote after the message `?`: whoever answers or closes had not read it. */
const UNREAD = `EXISTS (SELECT 1 FROM chat_messages WHERE chat_id = chats.id AND sender = 'customer' AND id > ?)`;

// ---- A person has it ---------------------------------------------------------------------------

/** How the people at BlackArk hear of a chat: an email, once the board may send mail. */
export type Desk = {
  mailer?: ReplyMailer | null;
  /** Where it goes: General@blackark.uk. */
  notify?: string | null;
  /** More addresses for the live chat, each with an email of its own. */
  also?: string[];
};

/** The customer sees it in the app, so it says only what it is. */
const SUBJECT = { en: "Live chat", el: "Ζωντανή συνομιλία" };

/** Said to staff, never with the customer's words. */
const OPENED =
  "A customer with 24/7 Priority Support asks for a person in the live chat.";

/**
 * Gives the chat its record, once, in one step: urgent, due within the hour that 24/7 support
 * promises (counted from the message that asked for a person), with the way back to the customer and
 * the email to BlackArk owed. False: the customer has not asked, it has its record already, or there is no
 * such open chat.
 */
async function toCase(sql: Sql, chat: Chat, now: number): Promise<boolean> {
  const by = "live-chat";
  const at = new Date(now).toISOString();
  const sourceRef = `chat:${chat.id}`;
  const asked = await sql.first<{ at: string }>(
    "SELECT at FROM chat_messages WHERE chat_id = ? AND author = ? ORDER BY id LIMIT 1",
    chat.id,
    ASKS,
  );
  if (!asked) return false;
  const its = "SELECT number FROM cases WHERE source_ref = ?";
  const unlinked = `(SELECT case_number FROM chats WHERE id = ?) IS NULL`;
  await sql.batch([
    [
      `INSERT OR IGNORE INTO cases (customer_id, channel, language, priority, plan, status, subject, sla_due_at, created_at, created_by, updated_at, source_ref)
       SELECT customer_id, 'in-app', language, 'urgent', plan, 'new', ?, ?, ?, ?, ?, ? FROM chats
        WHERE id = ? AND status = 'open' AND case_number IS NULL`,
      SUBJECT[chat.language],
      new Date(Date.parse(asked.at) + RESPONSE_MS).toISOString(),
      at,
      by,
      at,
      sourceRef,
      chat.id,
    ],
    [
      // Not copied: the conversation is read in the chat, and deleted with it.
      `INSERT INTO case_notes (case_number, at, author, body)
       SELECT number, ?, ?, ? FROM cases WHERE source_ref = ? AND ${unlinked}`,
      at,
      by,
      OPENED,
      sourceRef,
      chat.id,
    ],
    [
      `INSERT OR IGNORE INTO case_reach (case_number, install_id, email) SELECT number, ?, NULL FROM cases WHERE source_ref = ?`,
      chat.install_id,
      sourceRef,
    ],
    [
      `INSERT OR REPLACE INTO chat_alerts (chat_id, at, why)
       SELECT ?, ?, ? FROM cases WHERE source_ref = ? AND ${unlinked}`,
      chat.id,
      at,
      OPENED,
      sourceRef,
      chat.id,
    ],
    [
      `UPDATE chats SET case_number = (${its}), waiting = 1
        WHERE id = ? AND case_number IS NULL AND EXISTS (${its})`,
      sourceRef,
      chat.id,
      sourceRef,
    ],
  ]);
  const made = await findBySource(sql, sourceRef);
  if (made?.created_at !== at) return false;
  await appendAudit(
    sql,
    {
      actor: by,
      action: "chat.case",
      target: `livechat:${made.number}`,
      outcome: "ok",
    },
    now,
  );
  return true;
}

/**
 * The emails that BlackArk is owed, tried every five minutes until they have gone out or a person has
 * answered. All that are owed at the same moment are one email. It says which chats, never the
 * customer's words.
 */
export async function sendAlerts(
  sql: Sql,
  desk: Desk,
  now: number,
  chat: number | null = null,
  log: (line: string) => void = () => undefined,
): Promise<number> {
  await sql.run(
    "DELETE FROM chat_alerts WHERE chat_id IN (SELECT id FROM chats WHERE waiting = 0)",
  );
  if (!desk.mailer || !desk.notify) return 0;
  const owed = await sql.all<{
    chat_id: number;
    at: string;
    why: string;
    number: number;
  }>(
    `SELECT a.chat_id, a.at, a.why, c.case_number AS number FROM chat_alerts a JOIN chats c ON c.id = a.chat_id
      WHERE a.sent_at IS NULL AND c.case_number IS NOT NULL AND (? IS NULL OR a.chat_id = ?) ORDER BY a.at LIMIT 40`,
    chat,
    chat,
  );
  const [first] = owed;
  if (!first) return 0;
  const chats = owed.map((one) => `#${one.number}`).join(", ");
  const subject =
    owed.length === 1
      ? `Live chat ${chats} needs a person (urgent)`
      : `Live chat: ${owed.length} customers wait for a person (urgent)`;
  const text = [
    ...owed.map(
      (one) => `Live chat #${one.number}: ${one.why}\n/livechat/${one.number}`,
    ),
    "Read and answer on the Control Board. The reply is shown in the customer's chat.",
  ].join("\n\n");
  let sent = 0;
  for (const to of [desk.notify, ...(desk.also ?? [])])
    try {
      await desk.mailer.send({
        to,
        subject,
        text,
        html: replyHtml(text, "en", subject),
        language: "en",
        caseNumber: first.number,
      });
      sent += 1;
    } catch (error) {
      log(
        `control-board: the email about live chat ${chats} did not go out: ${(error as Error)?.name}`,
      );
    }
  // Nobody has it: still owed, tried again within five minutes, and shown on the Live chat page.
  if (sent === 0) return 0;
  const at = new Date(now).toISOString();
  await sql.batch(
    owed.map((one) => [
      "UPDATE chat_alerts SET sent_at = ? WHERE chat_id = ? AND at = ?",
      at,
      one.chat_id,
      one.at,
    ]),
  );
  return owed.length;
}

/**
 * Every five minutes: a customer who still waits for a person when their hour is nearly up, and every
 * hour after, whoever took the chat over. Nobody is forgotten because somebody else had it.
 */
export async function remindWaiting(sql: Sql, now: number): Promise<number> {
  const at = new Date(now).toISOString();
  const owe = (every: number) =>
    sql.run(
      `INSERT OR REPLACE INTO chat_alerts (chat_id, at, why)
     SELECT c.id, ?, 'The customer still waits for a person. An answer is due by ' || k.sla_due_at || '.'
       FROM chats c JOIN cases k ON k.number = c.case_number LEFT JOIN chat_alerts a ON a.chat_id = c.id
      WHERE c.status = 'open' AND c.waiting = 1 AND k.sla_due_at <= ?
        AND (a.chat_id IS NULL OR (a.sent_at IS NOT NULL AND (a.sent_at <= ?
             OR CAST(strftime('%s', a.sent_at) AS INTEGER) < CAST(strftime('%s', k.sla_due_at) AS INTEGER) - ?)))`,
      at,
      new Date(now + REMIND_BEFORE_MS).toISOString(),
      new Date(now - every).toISOString(),
      REMIND_BEFORE_MS / 1000,
    );
  const due = (await owe(REMIND_EVERY_MS)).changes;
  return due === 0 ? 0 : due + (await owe(REMIND_TOGETHER_MS)).changes;
}

/** Every five minutes: a chat whose customer asked for a person but has no number yet gets it now. */
export async function giveCases(
  sql: Sql,
  now: number,
  log: (line: string) => void = () => undefined,
): Promise<number> {
  let made = 0;
  for (const chat of await sql.all<Chat>(
    `SELECT * FROM chats WHERE status = 'open' AND case_number IS NULL AND ${ASKED} ORDER BY id LIMIT 50`,
  ))
    try {
      if (await toCase(sql, chat, now)) made += 1;
    } catch (error) {
      // One that fails never holds up the others; it is tried again in five minutes.
      log(
        `control-board: live chat ${placeOf(chat)} got no number: ${(error as Error)?.name}`,
      );
    }
  return made;
}

/**
 * A person who had read up to `after` answered or closed the chat. False when the customer wrote more
 * meanwhile: the chat then waits again, and BlackArk hears of it.
 */
async function answered(
  sql: Sql,
  number: number,
  after: number,
  now: number,
): Promise<boolean> {
  const at = new Date(now).toISOString();
  const unread = `SELECT id FROM chats WHERE case_number = ? AND ${UNREAD}`;
  await sql.batch([
    [
      `UPDATE chats SET waiting = ${UNREAD}, updated_at = ? WHERE case_number = ?`,
      after,
      at,
      number,
    ],
    [
      `UPDATE cases SET status = 'open' WHERE number = ? AND status IN ('waiting', 'solved', 'closed') AND EXISTS (${unread})`,
      number,
      number,
      after,
    ],
    [
      `INSERT OR REPLACE INTO chat_alerts (chat_id, at, why)
       SELECT id, ?, 'The customer wrote while BlackArk was answering.' FROM chats WHERE case_number = ? AND ${UNREAD}`,
      at,
      number,
      after,
    ],
  ]);
  return (await sql.first(unread, number, after)) === null;
}

// ---- Pages -------------------------------------------------------------------------------------

type Line = {
  at: string;
  who: string | null;
  body: string;
  automatic?: boolean;
};

/** What the customer wrote and what BlackArk answered, in order; `who`: the member of staff. */
async function conversation(sql: Sql, chat: Chat): Promise<Line[]> {
  const replies = chat.case_number
    ? await repliesOf(sql, chat.case_number)
    : [];
  return [
    ...withAutomatic(chat, await messagesOf(sql, chat.id)).map((one) => ({
      at: one.at,
      who: one.automatic ? "" : null,
      body: one.body,
      automatic: one.automatic,
    })),
    ...replies.map((one) => ({ at: one.at, who: one.author, body: one.body })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

type ListRow = Chat & {
  last: string | null;
  owner: string | null;
  sla_due_at: string | null;
};

const listChats = (sql: Sql, all: boolean) =>
  sql.all<ListRow>(
    `SELECT c.*, k.owner, k.sla_due_at,
            (SELECT body FROM chat_messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last
       FROM chats c LEFT JOIN cases k ON k.number = c.case_number ${all ? "" : "WHERE c.status = 'open'"}
      ORDER BY c.waiting DESC, CASE WHEN c.waiting = 1 THEN c.updated_at END ASC, c.updated_at DESC LIMIT 200`,
  );

function listPart(l: Lang, rows: ListRow[], now: number): Html {
  return html`<div class="scroll"><table>
<thead><tr><th>#</th><th>${t(l, "Customer")}</th><th>${t(l, "Status")}</th><th>${t(l, "Due by")}</th><th>${t(l, "Assigned to")}</th><th>${t(l, "Last message")}</th><th>${t(l, "Language")}</th><th>${t(l, "Plan")}</th><th>${t(l, "Updated")}</th></tr></thead>
<tbody>${
    rows.length === 0
      ? html`<tr><td colspan="9">${t(l, "No chats.")}</td></tr>`
      : rows.map(
          (row) =>
            html`<tr><td><a href="/livechat/${placeOf(row)}">${row.case_number ? `#${row.case_number}` : t(l, "No number yet")}</a></td><td><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a></td><td>${stateTag(l, row)}</td><td>${row.waiting && row.sla_due_at ? due(l, row.sla_due_at, now) : "–"}</td><td>${row.owner ?? "–"}</td><td>${(row.last ?? "").slice(0, 80)}</td><td>${row.language}</td><td>${t(l, row.plan)}</td><td>${when(l, row.updated_at)}</td></tr>`,
        )
  }</tbody></table></div>`;
}

/** When the customer's hour is up, and whether it was. */
const due = (l: Lang, at: string, now: number): Html =>
  html`${when(l, at)}${Date.parse(at) < now ? html` <span class="tag bad">${t(l, "overdue")}</span>` : ""}`;

function stateTag(l: Lang, row: Chat): Html {
  if (row.status === "closed")
    return html`<span class="tag muted">${t(l, "closed")}</span>`;
  if (row.case_number === null)
    return html`<span class="tag muted">${t(l, "Has not asked for a person")}</span>`;
  return row.waiting
    ? html`<span class="tag bad">${t(l, "Waiting for a person")}</span>`
    : html`<span class="tag ok">${t(l, "Answered")}</span>`;
}

/** `after`: the last message on screen, sent with the answer. It is inside the part that is renewed. */
async function threadPart(
  sql: Sql,
  l: Lang,
  row: Chat,
  now: number,
): Promise<Html> {
  const last = (await messagesOf(sql, row.id)).at(-1)?.id ?? 0;
  const its =
    row.waiting && row.case_number ? await getCase(sql, row.case_number) : null;
  return html`<input type="hidden" name="after" value="${String(last)}" form="reply"><input type="hidden" name="after" value="${String(last)}" form="close"><p>${stateTag(l, row)}${its ? html` · ${t(l, "Due by")} ${due(l, its.sla_due_at, now)}` : ""}</p>${thread(l, await conversation(sql, row))}`;
}

function thread(l: Lang, lines: Line[]): Html {
  return html`<ol class="timeline">${lines.map(
    (one) =>
      html`<li><time datetime="${one.at}">${when(l, one.at)}</time> <strong>${one.who === null ? t(l, "Customer") : `BlackArk (${one.automatic ? t(l, "automatic reply") : one.who})`}</strong><br>${one.body.split("\n").map((line, index) => html`${index ? html`<br>` : ""}${line}`)}</li>`,
  )}</ol>`;
}

async function chatPage(
  sql: Sql,
  frame: pages.Frame,
  row: Chat,
  canWrite: boolean,
  now: number,
  /** What was not sent: an error, and the words that go back into the box. */
  again: { error?: string; text?: string } = {},
) {
  const l = frame.lang;
  const its = row.case_number ? await getCase(sql, row.case_number) : null;
  const over = row.status === "closed" || its?.status === "closed";
  const csrf = html`<input type="hidden" name="csrf" value="${frame.csrf ?? ""}">`;
  return pages.layout(
    frame,
    row.case_number
      ? `${t(l, "Live chat")} #${row.case_number}`
      : t(l, "Live chat"),
    html`${again.error ? html`<p class="error" role="alert">${again.error}</p>` : ""}
<dl class="facts">
<dt>${t(l, "Customer")}</dt><dd><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a></dd>
<dt>${t(l, "Plan")}</dt><dd>${t(l, row.plan)}</dd>
<dt>${t(l, "Language")}</dt><dd>${row.language}</dd>
<dt>${t(l, "Version")}</dt><dd>${row.app_version}</dd>
${its ? html`<dt>${t(l, "Priority")}</dt><dd>${t(l, its.priority)}</dd>` : ""}
<dt>${t(l, "Assigned to")}</dt><dd>${its?.owner ?? t(l, "Nobody yet")}</dd>
</dl>
<div id="live" data-from="/livechat/${placeOf(row)}/part" aria-live="polite">${await threadPart(sql, l, row, now)}</div>
${
  !canWrite
    ? html`<p class="muted">${t(l, "Your role can read chats but not change them.")}</p>`
    : over
      ? html`<p class="muted">${t(l, "This chat is closed. The customer starts a new one by writing again.")}</p>`
      : its
        ? html`<form method="post" action="/livechat/${placeOf(row)}" class="stack" id="reply">
  ${csrf}<input type="hidden" name="action" value="reply">
  <label>${t(l, "Your answer (the customer sees it in the chat)")}<textarea name="body" rows="4" required maxlength="${String(MAX_MESSAGE)}">${again.text ?? ""}</textarea></label>
  <button type="submit">${t(l, "Send")}</button>
</form>
<form method="post" action="/livechat/${placeOf(row)}" class="stack">
  ${csrf}<input type="hidden" name="action" value="assign">
  <label>${t(l, "Assigned to")}<select name="owner"><option value="">${t(l, "Nobody yet")}</option>${(await assignable(sql)).map((name) => html`<option value="${name}"${name === its.owner ? html` selected` : ""}>${name}</option>`)}</select></label>
  <button type="submit">${t(l, "Save changes")}</button>
</form>
<form method="post" action="/livechat/${placeOf(row)}" class="stack" id="close">
  ${csrf}<input type="hidden" name="action" value="close">
  <p class="muted">${t(l, "The customer can read a closed chat for 1 week; then their messages are deleted. If they write again, a new chat starts.")}</p>
  <button type="submit" class="danger">${t(l, "Close the chat")}</button>
</form>`
        : html`<p class="muted">${t(l, "The customer got the automatic reply and has not asked for a person yet. If they do, you get an email, and you can answer here.")}</p>`
}
${its ? notesPart(l, row, await notes(sql, its.number), canWrite, csrf) : ""}
<script src="/livechat.js" defer></script>`,
  );
}

/** What staff write to each other about the chat. */
function notesPart(
  l: Lang,
  row: Chat,
  its: Note[],
  canWrite: boolean,
  csrf: Html,
): Html {
  return html`<h2>${t(l, "Internal notes")}</h2>
<ol class="timeline">${its.map(
    (note) =>
      html`<li><time datetime="${note.at}">${when(l, note.at)}</time> ${note.author}<br>${note.body.split("\n").map((line, index) => html`${index ? html`<br>` : ""}${line}`)}</li>`,
  )}</ol>
${
  canWrite
    ? html`<form method="post" action="/livechat/${placeOf(row)}" class="stack">
  ${csrf}<input type="hidden" name="action" value="note">
  <label>${t(l, "Add a note")}<textarea name="body" rows="3" maxlength="8000" required></textarea></label>
  <p class="muted">${t(l, "Notes are internal: the customer never sees them. Do not paste passwords, keys or a customer's personal data.")}</p>
  <button type="submit">${t(l, "Add a note")}</button>
</form>`
    : ""
}`;
}

/** Brings the conversation up to date every 5 seconds while the page is on screen; the form stays. */
export const LIVECHAT_SCRIPT = `"use strict";
(() => {
  const live = document.getElementById("live");
  if (!live) return;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const answer = await fetch(live.dataset.from, { credentials: "same-origin", redirect: "manual" });
      // The session ended: nothing of the chat stays on screen.
      if (answer.type === "opaqueredirect" || answer.status === 401 || answer.status === 403) return location.reload();
      if (!answer.ok) return;
      const text = await answer.text();
      if (text !== live.dataset.last) { live.innerHTML = text; live.dataset.last = text; }
    } catch {}
  }, 5000);
})();
`;

// ---- The extension -----------------------------------------------------------------------------

export function liveChat(
  sql: Sql,
  options: {
    /** INTAKE_SECRET: blackark.uk's signature. Without it no app can write. */
    secret?: string | null;
    now?: () => number;
    /** Lets the email go on after the customer has their answer. */
    later?: (work: Promise<unknown>) => void;
  } & Desk = {},
): Extension {
  const now = options.now ?? Date.now;
  /** A new chat starts only while BlackArk hears of it. */
  const told = Boolean(options.mailer && options.notify);

  async function intake(request: Request, secret: string): Promise<Response> {
    const signed = await readSigned(sql, request, secret, now());
    if (signed instanceof Response) return signed;
    const asked = readChat(signed.json);
    if (!asked) return json(400, { error: "Not a chat message." });
    asked.open &&= told;
    let chat: Chat | null;
    if (asked.message) {
      const taken = await takeMessage(
        sql,
        { ...asked, message: asked.message },
        now(),
      );
      if (taken === "busy") return json(429, { error: "Too many messages." });
      if (taken === "closed")
        return json(409, { error: "No new chat can start now." });
      // Also for a message sent again: the first time may have stopped before its case was made.
      const made =
        taken.chat.status === "open" &&
        !taken.chat.case_number &&
        (await toCase(sql, taken.chat, now()));
      chat = await getChat(sql, taken.chat.id);
      if (made || taken.tell) {
        const work = sendAlerts(sql, options, now(), taken.chat.id);
        if (options.later) options.later(work);
        else await work;
      }
    } else chat = await chatOf(sql, asked);
    return json(200, await forApp(sql, chat, asked.open));
  }

  /** Said on the page when BlackArk was to be told of a waiting customer and the email is stuck. */
  async function lateEmails(l: Lang): Promise<Html | string> {
    const late = await sql.first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM chat_alerts a JOIN chats c ON c.id = a.chat_id WHERE a.sent_at IS NULL AND c.waiting = 1 AND a.at <= ?",
      new Date(now() - LATE_MS).toISOString(),
    );
    return late?.n
      ? html`<p class="error" role="alert">${t(l, "The email that a customer waits for a person is not going out. Answer the chats below, and check the board's mail settings.")}</p>`
      : "";
  }

  return {
    async timeline(customerId): Promise<TimelineEvent[]> {
      return (
        await sql.all<Chat>(
          "SELECT * FROM chats WHERE customer_id = ? ORDER BY id DESC LIMIT 200",
          customerId,
        )
      ).map((row) => ({
        at: row.created_at,
        kind: "chat",
        number: row.case_number,
        place: placeOf(row),
        status: row.status,
      }));
    },

    async handlePublic(request, url) {
      if (url.pathname === "/livechat.js")
        return new Response(LIVECHAT_SCRIPT, {
          headers: {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": "max-age=3600",
            "x-content-type-options": "nosniff",
          },
        });
      if (url.pathname === "/intake/chat" && options.secret)
        return intake(request, options.secret);
      return null;
    },

    async handle(context: Context) {
      const { url, frame, session, lang } = context;
      const path = url.pathname;
      if (path !== "/livechat" && !path.startsWith("/livechat/")) return null;
      const role = session.account.role;
      if (!can(role, "cases.read")) return context.refuse();
      const canWrite = can(role, "cases.write");
      const method = context.request.method;
      const all = url.searchParams.get("status") === "all";

      if (path === "/livechat/part" && method === "GET")
        return respond(
          String(listPart(lang, await listChats(sql, all), context.now)),
        );
      if (path === "/livechat" && method === "GET") {
        await context.audit("view", "livechat");
        return respond(
          pages.layout(
            frame,
            t(lang, "Live chat"),
            html`<p class="filters">${
              all
                ? html`<a href="/livechat">${t(lang, "Only open")}</a> <strong>${t(lang, "All")}</strong>`
                : html`<strong>${t(lang, "Only open")}</strong> <a href="/livechat?status=all">${t(lang, "All")}</a>`
            }</p>
${await lateEmails(lang)}<div id="live" data-from="/livechat/part${all ? "?status=all" : ""}">${listPart(lang, await listChats(sql, all), context.now)}</div>
<script src="/livechat.js" defer></script>`,
          ),
        );
      }

      const one = /^\/livechat\/(auto-)?(\d{1,9})(\/part)?$/.exec(path);
      const row = one
        ? await sql.first<Chat>(
            `SELECT * FROM chats WHERE ${one[1] ? "id" : "case_number"} = ?`,
            Number(one[2]),
          )
        : null;
      if (!one || !row) return null;
      // The customer asked for a person meanwhile: the page that was open goes on under its number.
      if (one[1] && row.case_number)
        return redirect(`/livechat/${placeOf(row)}`);
      const target = `livechat:${placeOf(row)}`;
      if (method === "GET") {
        if (one[3])
          return respond(String(await threadPart(sql, lang, row, context.now)));
        await context.audit("view", target);
        return respond(await chatPage(sql, frame, row, canWrite, context.now));
      }
      if (one[3]) return respond("", 405);
      if (!canWrite) return context.refuse();
      const form = context.form ?? new URLSearchParams();
      const action = form.get("action");
      const its = row.case_number ? await getCase(sql, row.case_number) : null;
      if (action === "note") {
        const body = (form.get("body") ?? "").trim();
        if (!its || !body) return respond("", 400);
        await addNote(
          sql,
          its.number,
          session.account.username,
          body,
          context.now,
        );
        await context.audit(
          "chat.note",
          target,
          "ok",
          `${body.length} characters`,
        );
        return redirect(`/livechat/${placeOf(row)}`);
      }
      const goesOn = row.status === "open" && its && its.status !== "closed";
      if (action === "assign") {
        const owner = form.get("owner") || null;
        if (!goesOn || (owner && !(await assignable(sql)).includes(owner)))
          return respond("", 400);
        const changed = await changeCase(sql, its, { owner }, context.now);
        if (changed.length)
          await context.audit("chat.assign", target, "ok", changed.join(", "));
        return redirect(`/livechat/${placeOf(row)}`);
      }
      if (action !== "reply" && action !== "close") return respond("", 400);
      // The last message on the staff member's screen: one written after it is not answered yet.
      const after = Number(form.get("after") ?? "");
      if (!/^\d{1,15}$/.test(form.get("after") ?? "")) return respond("", 400);
      const text = (form.get("body") ?? "").trim();
      const again = async (error: string, status: number, words = text) =>
        respond(
          await chatPage(
            sql,
            frame,
            (await getChat(sql, row.id)) ?? row,
            canWrite,
            context.now,
            { error, text: words },
          ),
          status,
        );
      if (action === "close") {
        if (!goesOn) return again(t(lang, "This chat is closed."), 409);
        // One step, and only over what this person has read: a message that lands before it keeps the
        // chat open, and one that lands after it starts a new chat.
        const at = new Date(context.now).toISOString();
        const mine = `SELECT case_number FROM chats WHERE id = ? AND status = 'closed'`;
        await sql.batch([
          [
            `UPDATE chats SET status = 'closed', waiting = 0, updated_at = ?
              WHERE id = ? AND status = 'open' AND NOT ${UNREAD}`,
            at,
            row.id,
            after,
          ],
          [
            `UPDATE cases SET status = 'closed', updated_at = ? WHERE status != 'closed' AND number = (${mine})`,
            at,
            row.id,
          ],
        ]);
        const ended = (await getChat(sql, row.id))?.status === "closed";
        // Not read yet: the customer waits, and BlackArk hears of it.
        if (!ended) await answered(sql, its.number, after, context.now);
        await context.audit("chat.close", target, ended ? "ok" : "refused");
        return ended
          ? redirect(`/livechat/${placeOf(row)}`)
          : again(
              t(
                lang,
                "Still open: the customer wrote meanwhile. Read the chat and answer.",
              ),
              409,
            );
      }
      if (!text || text.length > MAX_MESSAGE)
        return again(t(lang, "Write the reply."), 400);
      // Shown in the chat only, in the words it was written in: no email, so no English copy.
      const outcome = goesOn
        ? await replyToCase(
            sql,
            null,
            its,
            session.account.username,
            { body: text, english: null },
            context.now,
          )
        : null;
      if (!its || !outcome) {
        await context.audit("chat.reply", target, "refused");
        return again(t(lang, "This chat is closed."), 409);
      }
      await context.audit(
        "chat.reply",
        target,
        outcome.reply ? "ok" : "refused",
        outcome.detail,
      );
      // The same words again were not sent, so they answer nothing.
      if (
        outcome.reply &&
        !(await answered(sql, its.number, after, context.now))
      )
        return again(
          t(
            lang,
            "Your reply was sent. The customer wrote meanwhile: read the chat and answer again.",
          ),
          409,
          "",
        );
      return redirect(`/livechat/${placeOf(row)}`);
    },
  };
}
