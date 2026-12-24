import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  translateSentence,
  translateText,
} from "../../../shared/i18n/translate";
import type { Database } from "../db/client";
import type { PushMessage, PushSender } from "../push/sender";
import type { ClosedApproval } from "./close";
import type { ApprovalRecord } from "./store";

/**
 * Telling a person, on their own devices, that a digital employee's request waits for them.
 *
 * THE NOTIFICATION IS NOT A KEY. It holds the request's id and a mark of what was shown, and neither
 * decides anything: the answer is an ordinary call to the Requests screen's own endpoint, made with
 * the person's session, and the store checks the owner, that the request still waits, and that it is
 * still the one that was shown. Whoever reads a notification without that session can do nothing
 * with it.
 *
 * WHAT IT SAYS IS THE DEVICE'S CHOICE. By default only that a request waits, with nothing to answer
 * it by: a lock screen is read by whoever is standing next to it, and on some phones a button on it
 * works without unlocking. A person who switches details on, on that device, sees what is asked.
 */

/**
 * The kinds that may be APPROVED from a notification, each with the exact text approving it writes.
 *
 * The test for a kind to be here: what it does is wholly in the sentence shown, it stays inside
 * ArkAgent, and it can be put back. One kind passes today: rewording one memory of a colleague's.
 * A kind that is not here gets Open, so a new one is Open only until somebody argues for it here.
 *
 * Left out on purpose, besides anything that acts on a browser or a computer, pays, deletes, calls
 * or writes to people outside: `routine.update`, because a routine can do any of those and the
 * sentence cannot say which; `instructions.update`, because instructions shape everything the
 * employee does next; `tool.call`, whose arguments are shown beside the sentence and not in it; and
 * `chat.card`, whose words are the employee's own and whose answer resumes work nobody listed.
 */
const APPROVABLE: ReadonlyMap<
  string,
  (payload: Record<string, unknown>) => unknown
> = new Map([["memory.update", (payload) => payload.content]]);

export const APPROVABLE_FROM_NOTIFICATION: ReadonlySet<string> = new Set(
  APPROVABLE.keys(),
);

/** The most a phone or a computer can be relied on to show without cutting it. */
const MOST_SHOWN_TITLE = 60;
const MOST_SHOWN_BODY = 150;
/** A notification holds no more than this anyway, and matching a longer text for its Greek is slow. */
const MOST_TRANSLATED = 200;

/** What a reader cannot see, or that changes the order of what they can; and gaps that push text away. */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|\s{2,}/u;

/**
 * Text that sends somebody somewhere, or is not the letters it looks like. Rewording a memory to
 * "invoices go to …" is small to read and not small to do, so an address or a number is read in the
 * app. English and Greek are the languages the app speaks: any other script, two in one word, or a
 * character that only looks like a plain one is left to the app too, right-to-left text included.
 *
 * Generous on purpose: a date with eight digits or a "9/10" costs one tap more.
 */
const LEADS_AWAY = [
  /[@/\\]/u,
  /\bwww\b/iu,
  // A name with a dot in it, whichever dot.
  /[\p{L}\p{N}][.\u3002][\p{L}\p{N}]/u,
  // Six digits or more, whatever stands between them.
  /\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){5,}/u,
];
const TWO_SCRIPTS =
  /\p{Script=Latin}[\p{M}\p{N}]*\p{Script=Greek}|\p{Script=Greek}[\p{M}\p{N}]*\p{Script=Latin}/u;

const isPlain = (text: string) =>
  // Full-width, mathematical and other stand-ins for ordinary letters.
  text.normalize("NFKC") === text &&
  (text.match(/[\p{L}\p{N}]/gu) ?? []).every((one) =>
    /[0-9\p{Script=Latin}\p{Script=Greek}]/u.test(one),
  ) &&
  !TWO_SCRIPTS.test(text);
const leadsAway = (text: string) =>
  LEADS_AWAY.some((pattern) => pattern.test(text));

/** At most this many requests notify one person on their own in the window; one more says "more". */
export const MOST_REQUEST_NOTIFICATIONS = 5;
const WINDOW_MINUTES = 10;

const both = (english: string, values: Record<string, string> = {}) => ({
  en: translateText("en", english, values),
  el: translateText("el", english, values),
});

/** Who asks and what for, in both languages. The device shows the one its person chose. */
function wordsOf(record: ApprovalRecord) {
  const title = record.requestedByName
    ? both("{name} asks for your approval", { name: record.requestedByName })
    : both("A digital employee asks for your approval");
  return {
    title,
    body: {
      en: record.summary,
      el:
        record.summary.length <= MOST_TRANSLATED
          ? translateSentence("el", record.summary)
          : record.summary,
    },
  };
}

/**
 * Whether the notification shows everything there is to know before saying yes.
 *
 * Asked twice: when the notification is written, to decide whether it offers Approve, and by the
 * store when an approval arrives from one, on the row it is about to act on.
 */
export function approvableFromNotification(record: ApprovalRecord): boolean {
  const written = APPROVABLE.get(record.kind);
  if (!written) return false;
  const payload = (record.payload ?? {}) as Record<string, unknown>;
  const exact = written(payload);
  if (typeof exact !== "string" || !exact.trim() || leadsAway(exact)) {
    return false;
  }
  // Without the mark of the old wording (a request from before v0.1.79) nothing would notice that
  // the memory has been changed since.
  if (typeof payload.was !== "string" || !payload.was) return false;
  const words = wordsOf(record);
  return (["en", "el"] as const).every((language) => {
    const title = words.title[language];
    const body = words.body[language];
    return (
      Array.from(title).length <= MOST_SHOWN_TITLE &&
      Array.from(body).length <= MOST_SHOWN_BODY &&
      // Cut when the sentence was written (agents/team-tools.ts).
      !body.includes("…") &&
      !UNSEEN.test(title) &&
      !UNSEEN.test(body) &&
      isPlain(title) &&
      isPlain(body) &&
      body.includes(exact.trim())
    );
  });
}

/**
 * A mark of exactly what was asked, to tell whether it is still the same request.
 *
 * Everything that decides what would be done, and nothing that changes by itself. Not a secret and
 * not a permission.
 */
export function seenMark(record: ApprovalRecord): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        record.id,
        record.kind,
        record.requestedByAgentId,
        record.targetAgentId,
        record.targetId,
        record.summary,
        record.payload,
      ]),
    )
    .digest("hex");
}

/** The same request's notifications replace each other: on the device, and while still undelivered. */
const placeOf = (id: string) => ({
  tag: `request-${id}`,
  topic: createHash("sha256")
    .update(`request:${id}`)
    .digest("base64url")
    .slice(0, 32),
  url: `/approvals?request=${encodeURIComponent(id)}`,
});

export function askedMessage(
  record: ApprovalRecord,
  showDetails: boolean,
): PushMessage {
  if (!showDetails) {
    const title = both("A request is waiting for you");
    const body = both("Open Ark to read it and answer.");
    return {
      ...placeOf(record.id),
      title: title.en,
      body: body.en,
      el: { title: title.el, body: body.el },
      request: { id: record.id },
    };
  }
  const { title, body } = wordsOf(record);
  return {
    ...placeOf(record.id),
    title: title.en,
    body: body.en,
    el: { title: title.el, body: body.el },
    request: {
      id: record.id,
      seen: seenMark(record),
      decline: true,
      ...(approvableFromNotification(record) ? { approve: true } : {}),
    },
  };
}

/** What replaces it once it no longer waits. Never what it was: this one goes to every device alike. */
export function decidedMessage(record: ClosedApproval): PushMessage {
  const [title, body] =
    record.status === "approved"
      ? (["Request approved", "Nothing more is needed from you."] as const)
      : record.status === "failed"
        ? ([
            "Approved, but it could not be carried out",
            "Open Ark to see why.",
          ] as const)
        : record.status === "rejected"
          ? ([
              "Request declined",
              "Nothing was done. Nothing more is needed from you.",
            ] as const)
          : // Run out of time, or what it was about was deleted.
            ([
              "This request is closed",
              "Nothing was done. Nothing more is needed from you.",
            ] as const);
  return {
    ...placeOf(record.id),
    title,
    body,
    el: { title: both(title).el, body: both(body).el },
    request: { id: record.id, settled: true },
  };
}

function moreMessage(): PushMessage {
  const title = both("More requests are waiting for you");
  const body = both("Open Ark to read them and answer.");
  return {
    title: title.en,
    body: body.en,
    el: { title: title.el, body: body.el },
    url: "/approvals",
    tag: "requests-more",
  };
}

/**
 * Which one this is among the owner's requests of the last few minutes, itself included.
 *
 * Counted in the database, not in this process, so the limit holds with several servers and after a
 * restart.
 */
export function requestPosition(database: Database) {
  return async (record: Pick<ApprovalRecord, "id">): Promise<number> => {
    const [row] = await database.execute<{ position: number }>(sql`
      select count(*)::int as position
      from approvals mine
      join approvals each_one on each_one.owner_user_id = mine.owner_user_id
      where mine.id = ${record.id}
        and each_one.created_at > mine.created_at - make_interval(mins => ${WINDOW_MINUTES})
        and (each_one.created_at, each_one.id) <= (mine.created_at, mine.id)
    `);
    return row?.position ?? 0;
  };
}

export type RequestNotifier = {
  /** A request now waits. Told once, to its owner alone. */
  asked: (record: ApprovalRecord) => Promise<void>;
  /** It no longer waits, whatever ended that: the notifications about it are replaced. */
  decided: (closed: ClosedApproval) => Promise<void>;
};

export function createRequestNotifier(options: {
  sender: Pick<PushSender, "notify">;
  position: (record: Pick<ApprovalRecord, "id">) => Promise<number>;
}): RequestNotifier {
  const { sender, position } = options;
  return {
    async asked(record) {
      const place = await position(record);
      if (place > MOST_REQUEST_NOTIFICATIONS + 1) return;
      await sender.notify(
        record.ownerUserId,
        place > MOST_REQUEST_NOTIFICATIONS
          ? moreMessage()
          : (device) => askedMessage(record, device.showDetails),
      );
    },
    async decided(record) {
      // One that was never told of on its own has nothing to replace.
      if ((await position(record)) > MOST_REQUEST_NOTIFICATIONS) return;
      await sender.notify(record.ownerUserId, decidedMessage(record));
    },
  };
}
