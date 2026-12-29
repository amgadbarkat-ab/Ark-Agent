/**
 * Support cases (#149, milestone 2), an extension of the board.
 *
 * A case has:
 * - a number and a customer id;
 * - a channel (in the app or email: Amgad, 18 Nov, support is in-app, with email kept for what
 *   still arrives at support@) and a language (el, en);
 * - the customer's plan when it was opened (trial or paid), an urgency (urgent or normal), a status
 *   and an owner (a board account);
 * - an SLA due time from the plan and the urgency, in Athens business hours (business-hours.ts),
 *   worked out again when the urgency changes;
 * - optionally a GitHub issue it is linked to;
 * - internal notes, kept as written: a note is never changed or removed.
 *
 * Who may do what is in roles.ts: everyone signed in reads cases; read-only cannot change them.
 * Every case opened, changed or noted goes into the audit log; a note's text does not.
 */
import {
  type Context,
  CUSTOMER_ID,
  type Extension,
  redirect,
  respond,
} from "./board";
import {
  slaDue as businessDue,
  type Calendar,
  type Plan,
} from "./business-hours";
import { type Html, html } from "./html";
import { type Lang, t, when } from "./i18n";
import { assistantMayAnswer } from "./keys";
import { OPEN_STATUSES } from "./open-work";
import { hasActive247, latest247, type SupportOrder } from "./orders";
import * as pages from "./pages";
import {
  MAX_REPLY,
  type Reply,
  type ReplyMailer,
  readReply,
  repliesOf,
  replyRoute,
  replyToCase,
} from "./replies";
import { can } from "./roles";
import type { CheckinExport } from "./sources";
import { type Sql, untilTable } from "./sql";
import { customerRows, type TimelineEvent } from "./summary";

export const CHANNELS = ["in-app", "email"] as const;
export const LANGUAGES = ["el", "en"] as const;
export const PRIORITIES = ["urgent", "normal"] as const;
export const PLANS = ["trial", "paid"] as const;
export const STATUSES = ["new", "open", "waiting", "solved", "closed"] as const;

/**
 * The customer id of a case sent from an install that is not activated yet (Help & support before
 * activation, Amgad 23 Nov 2026): no BlackArk proof says whose install it is. Its plan shows as
 * "none". The cases table keeps "trial" underneath (its plan column takes only trial or paid, and a
 * running board's table is not rebuilt for this), which also gives it the normal answer time.
 */
export const UNVERIFIED_CUSTOMER = "unverified";

/** How soon a 24/7 Priority Support customer's case is due: 1 hour, any day, any time. */
const HOUR_247 = 60 * 60 * 1000;

/** The plan a person sees: "none" for an unverified case still on its first plan. */
export function shownPlan(row: Pick<Case, "customer_id" | "plan">): string {
  return row.customer_id === UNVERIFIED_CUSTOMER && row.plan === "trial"
    ? "none"
    : row.plan;
}

export type Channel = (typeof CHANNELS)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Status = (typeof STATUSES)[number];

const isOpen = (status: Status) =>
  (OPEN_STATUSES as readonly Status[]).includes(status);

export type Case = {
  number: number;
  customer_id: string;
  channel: Channel;
  language: "el" | "en";
  priority: Priority;
  plan: Plan;
  status: Status;
  subject: string;
  owner: string | null;
  github_issue: number | null;
  sla_due_at: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  source_ref: string | null;
};

export type Note = {
  id: number;
  case_number: number;
  at: string;
  author: string;
  body: string;
};

/** Why a mail on a case is not given to the support assistant (intake.ts). */
export type Held = "other-address" | "check-failed" | "check-unclear";
export type Mail = { held: Held | null };

/** The cases (`c`) the support assistant may see. A new kind of case is none until it is named here. */
export const SUPPORT_CASE =
  "(c.source_ref IS NULL OR c.source_ref LIKE 'app:%' OR c.source_ref LIKE 'mail:%')";

export type NewCase = {
  customerId: string;
  channel: Channel;
  language: "el" | "en";
  priority: Priority;
  plan: Plan;
  subject: string;
  owner?: string | null;
  githubIssue?: number | null;
  note?: string;
  /** The note is mail. */
  mail?: Mail;
  /** Where an automatic case came from (`app:<nonce>`, `mail:<message id>`), so it is opened once. */
  sourceRef?: string;
};

function slaDue(
  createdAt: string,
  plan: Plan,
  priority: Priority,
  calendar: Calendar,
): string {
  return new Date(
    businessDue(Date.parse(createdAt), plan, priority, calendar),
  ).toISOString();
}

export async function openCase(
  sql: Sql,
  input: NewCase,
  by: string,
  now: number,
  calendar: Calendar = {},
): Promise<Case> {
  const at = new Date(now).toISOString();
  // 24/7 Priority Support (orders.ts): a response within 1 hour, around the clock. The order's own
  // case is not a support request, so it keeps its normal urgency.
  const priority247 =
    !input.sourceRef?.startsWith("order:") &&
    (await hasActive247(sql, input.customerId));
  const priority = priority247 ? "urgent" : input.priority;
  const due = priority247
    ? new Date(now + HOUR_247).toISOString()
    : slaDue(at, input.plan, input.priority, calendar);
  const result = await sql.run(
    `INSERT INTO cases (customer_id, channel, language, priority, plan, status, subject, owner, github_issue, sla_due_at, created_at, created_by, updated_at, source_ref)
     VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.customerId,
    input.channel,
    input.language,
    priority,
    input.plan,
    input.subject,
    input.owner ?? null,
    input.githubIssue ?? null,
    due,
    at,
    by,
    at,
    input.sourceRef ?? null,
  );
  const made = result.lastRowId;
  if (input.note?.trim())
    await addNote(sql, made, by, input.note, now, input.mail);
  return (await getCase(sql, made)) as Case;
}

export function findBySource(
  sql: Sql,
  sourceRef: string,
): Promise<Case | null> {
  return sql.first<Case>("SELECT * FROM cases WHERE source_ref = ?", sourceRef);
}

export function getCase(sql: Sql, number: number): Promise<Case | null> {
  return sql.first<Case>("SELECT * FROM cases WHERE number = ?", number);
}

export async function listCases(
  sql: Sql,
  filter: { openOnly?: boolean; customerId?: string },
): Promise<Case[]> {
  const rows = filter.customerId
    ? await sql.all<Case>(
        "SELECT * FROM cases WHERE customer_id = ? ORDER BY number DESC LIMIT 500",
        filter.customerId,
      )
    : await sql.all<Case>("SELECT * FROM cases ORDER BY number DESC LIMIT 500");
  return rows.filter((row) => !filter.openOnly || isOpen(row.status));
}

export function notes(sql: Sql, number: number): Promise<Note[]> {
  return sql.all<Note>(
    "SELECT * FROM case_notes WHERE case_number = ? ORDER BY id",
    number,
  );
}

export async function addNote(
  sql: Sql,
  number: number,
  author: string,
  body: string,
  now: number,
  mail?: Mail,
) {
  const at = new Date(now).toISOString();
  const kept =
    mail &&
    (await untilTable(
      sql.all("SELECT 1 FROM case_mail_checks LIMIT 1").then(() => true),
      false,
    ));
  await sql.batch([
    [
      "INSERT INTO case_notes (case_number, at, author, body) VALUES (?, ?, ?, ?)",
      number,
      at,
      author,
      body.slice(0, 8000),
    ],
    ...(kept
      ? [
          [
            "INSERT INTO case_mail_checks (note_id, held) SELECT MAX(id), ? FROM case_notes WHERE case_number = ?",
            mail.held,
            number,
          ] as [string, string | null, number],
        ]
      : []),
    ["UPDATE cases SET updated_at = ? WHERE number = ?", at, number],
  ]);
}

/** The customer asked for a person (assistant-cases.ts): the case waits for BlackArk again. */
export async function needsPerson(
  sql: Sql,
  number: number,
  now: number,
): Promise<void> {
  const at = new Date(now).toISOString();
  await sql.batch([
    [
      "INSERT OR IGNORE INTO case_needs_person (case_number, at) VALUES (?, ?)",
      number,
      at,
    ],
    [
      "UPDATE cases SET status = 'open', updated_at = ? WHERE number = ? AND status IN ('waiting', 'solved')",
      at,
      number,
    ],
  ]);
}

/** The open cases whose customer asked for a person and has had no answer from one since. */
async function needingPerson(sql: Sql): Promise<Set<number>> {
  const rows = await untilTable(
    sql.all<{ number: number }>(
      `SELECT c.number FROM case_needs_person p JOIN cases c ON c.number = p.case_number
        WHERE c.status IN ('new', 'open', 'waiting') AND NOT EXISTS (SELECT 1 FROM case_replies r
          WHERE r.case_number = c.number AND r.author NOT LIKE '${ASSISTANT_AUTHOR}%' AND r.at >= p.at)`,
    ),
    [],
  );
  return new Set(rows.map((row) => row.number));
}

type HeldNote = {
  id: number;
  case_number: number;
  held: Held | null;
  waits: number;
};

/**
 * The mail that the assistant is not given, on one case or on every open one, and whether it still waits
 * for a person: nobody at BlackArk has written a reply or a note after it. Nothing while the assistant is
 * switched off: every case waits for a person then.
 */
async function heldMail(sql: Sql, number?: number): Promise<HeldNote[]> {
  if (!(await assistantMayAnswer(sql))) return [];
  return untilTable(
    sql.all<HeldNote>(
      `SELECT n.id, n.case_number, m.held, c.status IN ('new', 'open', 'waiting') AND NOT EXISTS (
              SELECT 1 FROM case_notes later WHERE later.case_number = n.case_number AND later.id > n.id
                 AND later.author NOT LIKE 'intake:%' AND later.author NOT LIKE '${ASSISTANT_AUTHOR}%') AS waits
         FROM cases c JOIN case_notes n ON n.case_number = c.number LEFT JOIN case_mail_checks m ON m.note_id = n.id
        WHERE n.author = 'intake:mail' AND (m.note_id IS NULL OR m.held IS NOT NULL) AND ${SUPPORT_CASE}
          AND ${number === undefined ? "c.status IN ('new', 'open', 'waiting')" : "c.number = ?"}`,
      ...(number === undefined ? [] : [number]),
    ),
    [],
  );
}

const HELD_WORDS: Record<Held | "before", string> = {
  "other-address": "from another address",
  "check-failed": "failed the sender check",
  "check-unclear": "not clearly from this address",
  before: "arrived before the sender check",
};

const heldTag = (l: Lang, note: HeldNote) =>
  html` <span class="tag warn">${t(l, "Not given to the assistant")}: ${t(l, HELD_WORDS[note.held ?? "before"])}</span>`;

const mailTag = (l: Lang) =>
  html` <span class="tag warn">${t(l, "Mail waits for a person")}</span>`;

const personTag = (l: Lang) =>
  html` <span class="tag bad">${t(l, "The customer asks for a person")}</span>`;

/**
 * How the support assistant's notes and replies are signed (assistant-cases.ts), with its key's name
 * after it. Nobody on the staff can sign so: a user name holds no colon.
 */
export const ASSISTANT_AUTHOR = "assistant:";

/** The assistant's answer that waits for a person, in the case's reply box. */
export type Draft = {
  id: string;
  at: string;
  author: string;
  body: string;
  english: string | null;
  /** 1 when the customer wrote something that the assistant had not read. */
  behind: number;
};

const draftOf = (sql: Sql, number: number) =>
  untilTable(
    sql.first<Draft>(
      `SELECT id, at, author, body, english, EXISTS (SELECT 1 FROM case_notes n
        WHERE n.case_number = d.case_number AND n.id > d.after AND n.author LIKE 'intake:%') AS behind
       FROM case_drafts d WHERE case_number = ?`,
      number,
    ),
    null,
  );

const draftedCases = async (sql: Sql) =>
  new Set(
    (
      await untilTable(
        sql.all<{ case_number: number }>("SELECT case_number FROM case_drafts"),
        [],
      )
    ).map((one) => one.case_number),
  );

const draftTag = (l: Lang) =>
  html` <span class="tag warn">${t(l, "A draft waits for you")}</span>`;

function authorName(l: Lang, author: string): Html {
  return author.startsWith(ASSISTANT_AUTHOR)
    ? html`<strong>${t(l, "BlackArk's AI assistant")}</strong> (${author.slice(ASSISTANT_AUTHOR.length)})`
    : html`<strong>${author}</strong>`;
}

/** How a case's customer can be answered: the install it came from (the app) and an email address. */
export type Reach = { install_id: string | null; email: string | null };

export async function setReach(
  sql: Sql,
  number: number,
  reach: { installId?: string | null; email?: string | null },
): Promise<void> {
  await sql.run(
    "INSERT OR REPLACE INTO case_reach (case_number, install_id, email) VALUES (?, ?, ?)",
    number,
    reach.installId ?? null,
    reach.email ?? null,
  );
}

export function reachOf(sql: Sql, number: number): Promise<Reach | null> {
  return sql.first<Reach>(
    "SELECT install_id, email FROM case_reach WHERE case_number = ?",
    number,
  );
}

export type CaseChange = {
  status?: Status;
  priority?: Priority;
  /** Set by a person, e.g. on an email case from a paying customer (mail carries no signed plan). */
  plan?: Plan;
  owner?: string | null;
  githubIssue?: number | null;
};

/** Applies the changes that differ, and says what changed ("status new→open"), for the audit log. */
export async function changeCase(
  sql: Sql,
  current: Case,
  change: CaseChange,
  now: number,
  calendar: Calendar = {},
): Promise<string[]> {
  const changed: string[] = [];
  const next = { ...current };
  if (change.status && change.status !== current.status) {
    changed.push(`status ${current.status}→${change.status}`);
    next.status = change.status;
  }
  if (change.priority && change.priority !== current.priority) {
    changed.push(`priority ${current.priority}→${change.priority}`);
    next.priority = change.priority;
  }
  if (change.plan && change.plan !== current.plan) {
    changed.push(`plan ${current.plan}→${change.plan}`);
    next.plan = change.plan;
  }
  // A live chat keeps the hour that 24/7 support promises, whatever else is changed: its reminders
  // follow that deadline.
  if (
    (next.priority !== current.priority || next.plan !== current.plan) &&
    !current.source_ref?.startsWith("chat:")
  ) {
    next.sla_due_at = slaDue(
      current.created_at,
      next.plan,
      next.priority,
      calendar,
    );
  }
  if (change.owner !== undefined && change.owner !== current.owner) {
    changed.push(`owner ${current.owner ?? "-"}→${change.owner ?? "-"}`);
    next.owner = change.owner;
  }
  if (
    change.githubIssue !== undefined &&
    change.githubIssue !== current.github_issue
  ) {
    changed.push(
      `github ${current.github_issue ?? "-"}→${change.githubIssue ?? "-"}`,
    );
    next.github_issue = change.githubIssue;
  }
  if (changed.length) {
    await sql.run(
      "UPDATE cases SET status = ?, priority = ?, plan = ?, owner = ?, github_issue = ?, sla_due_at = ?, updated_at = ? WHERE number = ?",
      next.status,
      next.priority,
      next.plan,
      next.owner,
      next.github_issue,
      next.sla_due_at,
      new Date(now).toISOString(),
      current.number,
    );
  }
  return changed;
}

export function overdue(row: Case, now: number): boolean {
  return isOpen(row.status) && Date.parse(row.sla_due_at) < now;
}

/** Board accounts a case can be given to: active owners, admins and support. */
async function assignable(sql: Sql): Promise<string[]> {
  const rows = await sql.all<{ username: string }>(
    "SELECT username FROM accounts WHERE status = 'active' AND role IN ('owner', 'admin', 'support') ORDER BY username",
  );
  return rows.map((row) => row.username);
}

// ---- Pages -------------------------------------------------------------------------------------

const CHANNEL_NAMES: Record<Channel, string> = {
  "in-app": "In the app",
  email: "Email",
};
const LANGUAGE_NAMES: Record<string, string> = { el: "Greek", en: "English" };

function options<T extends string>(
  lang: Lang,
  values: readonly T[],
  selected: string,
  label: (value: T) => string,
) {
  return values.map(
    (value) =>
      html`<option value="${value}"${value === selected ? html` selected` : ""}>${t(lang, label(value))}</option>`,
  );
}

function githubLink(repo: string, issue: number | null): Html {
  return issue
    ? html`<a href="https://github.com/${repo}/issues/${issue}" rel="noreferrer">#${issue}</a>`
    : html`–`;
}

function dueCell(lang: Lang, row: Case, now: number): Html {
  return html`${when(lang, row.sla_due_at)}${overdue(row, now) ? html` <span class="tag bad">${t(lang, "overdue")}</span>` : ""}`;
}

function listPage(
  frame: pages.Frame,
  rows: Case[],
  openOnly: boolean,
  now: number,
  repo: string,
  canWrite: boolean,
  priority247: Set<string> = new Set(),
  wantPerson: Set<number> = new Set(),
  mailWaits: Set<number> = new Set(),
  drafts: Set<number> = new Set(),
) {
  const l = frame.lang;
  return pages.layout(
    frame,
    t(l, "Cases"),
    html`<p class="filters">${
      openOnly
        ? html`<strong>${t(l, "Only open")}</strong> <a href="/cases?status=all">${t(l, "All")}</a>`
        : html`<a href="/cases">${t(l, "Only open")}</a> <strong>${t(l, "All")}</strong>`
    }${canWrite ? html` · <a class="button" href="/cases/new">${t(l, "New case")}</a>` : ""}</p>
<div class="scroll"><table>
<thead><tr><th>#</th><th>${t(l, "Customer")}</th><th>${t(l, "Subject")}</th><th>${t(l, "Channel")}</th><th>${t(l, "Language")}</th><th>${t(l, "Priority")}</th><th>${t(l, "Status")}</th><th>${t(l, "Assigned to")}</th><th>${t(l, "Due by")}</th><th>${t(l, "GitHub issue")}</th></tr></thead>
<tbody>${
      rows.length === 0
        ? html`<tr><td colspan="10">${t(l, "No cases.")}</td></tr>`
        : rows.map(
            (row) =>
              html`<tr><td><a href="/cases/${row.number}">#${row.number}</a></td><td><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a>${priority247.has(row.customer_id) ? html` <span class="tag bad">24/7</span>` : ""}</td><td>${row.subject}${wantPerson.has(row.number) ? personTag(l) : ""}${mailWaits.has(row.number) ? mailTag(l) : ""}${drafts.has(row.number) ? draftTag(l) : ""}</td><td>${t(l, CHANNEL_NAMES[row.channel])}</td><td>${row.language}</td><td>${t(l, row.priority)}</td><td>${t(l, row.status)}</td><td>${row.owner ?? "–"}</td><td>${dueCell(l, row, now)}</td><td>${githubLink(repo, row.github_issue)}</td></tr>`,
          )
    }</tbody></table></div>`,
  );
}

function newCasePage(
  frame: pages.Frame,
  customer: string,
  owners: string[],
  error?: string,
) {
  const l = frame.lang;
  return pages.layout(
    frame,
    t(l, "New case"),
    html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<form method="post" action="/cases" class="stack">
  <input type="hidden" name="csrf" value="${frame.csrf ?? ""}">
  <label>${t(l, "Customer id")}<input name="customer" value="${customer}" required maxlength="80"></label>
  <label>${t(l, "Subject")}<input name="subject" required maxlength="200"></label>
  <label>${t(l, "Channel")}<select name="channel">${options(l, CHANNELS, "in-app", (value) => CHANNEL_NAMES[value])}</select></label>
  <label>${t(l, "Language")}<select name="language">${options(l, LANGUAGES, "el", (value) => LANGUAGE_NAMES[value] ?? value)}</select></label>
  <label>${t(l, "Priority")}<select name="priority">${options(l, PRIORITIES, "normal", (value) => value)}</select></label>
  <label>${t(l, "Assigned to")}<select name="owner"><option value="">${t(l, "Nobody yet")}</option>${owners.map((name) => html`<option value="${name}">${name}</option>`)}</select></label>
  <label>${t(l, "GitHub issue")}<input name="github" inputmode="numeric" pattern="[0-9]{0,7}" placeholder="${t(l, "Issue number, or empty")}"></label>
  <label>${t(l, "Internal notes")}<textarea name="note" rows="5" maxlength="8000"></textarea></label>
  <p class="muted">${t(l, "Notes are internal: the customer never sees them. Do not paste passwords, keys or a customer's personal data.")}</p>
  <button type="submit">${t(l, "Open the case")}</button>
</form>`,
  );
}

function casePage(
  frame: pages.Frame,
  row: Case,
  caseNotes: Note[],
  owners: string[],
  now: number,
  repo: string,
  canWrite: boolean,
  answers: {
    replies: Reply[];
    route: Route;
    support247?: SupportOrder | null;
    chat?: { part: Html; last: number } | null;
    wantsPerson?: boolean;
    held?: HeldNote[];
    draft: Draft | null;
  },
  error?: string,
) {
  const l = frame.lang;
  const held = answers.held ?? [];
  const heldNote = (id: number) => {
    const note = held.find((one) => one.id === id);
    return note ? heldTag(l, note) : "";
  };
  const csrf = frame.csrf ?? "";
  return pages.layout(
    frame,
    `${t(l, "Case")} #${row.number}: ${row.subject}`,
    html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<dl class="facts">
<dt>${t(l, "Customer")}</dt><dd><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a></dd>
<dt>${t(l, "Channel")}</dt><dd>${t(l, CHANNEL_NAMES[row.channel])}</dd>
<dt>${t(l, "Language")}</dt><dd>${t(l, LANGUAGE_NAMES[row.language] ?? row.language)}</dd>
<dt>${t(l, "Plan")}</dt><dd>${t(l, shownPlan(row))}</dd>
${support247Fact(l, answers.support247 ?? null)}
<dt>${t(l, "Priority")}</dt><dd>${t(l, row.priority)}</dd>
<dt>${t(l, "Status")}</dt><dd>${t(l, row.status)}${answers.wantsPerson ? personTag(l) : ""}${held.some((note) => note.waits) ? mailTag(l) : ""}</dd>
<dt>${t(l, "Assigned to")}</dt><dd>${row.owner ?? t(l, "Nobody yet")}</dd>
<dt>${t(l, "Due by")}</dt><dd>${dueCell(l, row, now)}</dd>
<dt>${t(l, "GitHub issue")}</dt><dd>${githubLink(repo, row.github_issue)}</dd>
<dt>${t(l, "Opened")}</dt><dd>${when(l, row.created_at)} · ${row.created_by}</dd>
</dl>
${
  canWrite
    ? html`<form method="post" action="/cases/${row.number}" class="stack">
  <input type="hidden" name="csrf" value="${csrf}">
  <input type="hidden" name="action" value="update"><input type="hidden" name="after" value="${String(answers.chat?.last ?? 0)}">
  <label>${t(l, "Status")}<select name="status">${options(l, STATUSES, row.status, (value) => value)}</select></label>
  <label>${t(l, "Priority")}<select name="priority">${options(l, PRIORITIES, row.priority, (value) => value)}</select></label>
  <label>${t(l, "Plan")}<select name="plan">${options(l, PLANS, row.plan, (value) => value)}</select></label>
  <label>${t(l, "Assigned to")}<select name="owner"><option value="">${t(l, "Nobody yet")}</option>${owners.map((name) => html`<option value="${name}"${name === row.owner ? html` selected` : ""}>${name}</option>`)}</select></label>
  <label>${t(l, "GitHub issue")}<input name="github" inputmode="numeric" pattern="[0-9]{0,7}" value="${row.github_issue ?? ""}" placeholder="${t(l, "Issue number, or empty")}"></label>
  <button type="submit">${t(l, "Save changes")}</button>
</form>`
    : html`<p class="muted">${t(l, "Your role can read cases but not change them.")}</p>`
}
${answers.chat?.part ?? ""}
${repliesSection(l, csrf, row, answers, canWrite)}
<h2>${t(l, "Internal notes")}</h2>
<ol class="timeline">${
      caseNotes.length === 0
        ? html`<li>${t(l, "No notes yet.")}</li>`
        : caseNotes.map(
            (note) =>
              html`<li><time datetime="${note.at}">${when(l, note.at)}</time> ${authorName(l, note.author)}${heldNote(note.id)}<br>${note.body.split("\n").map((line, index) => html`${index ? html`<br>` : ""}${line}`)}</li>`,
          )
    }</ol>
${
  canWrite
    ? html`<form method="post" action="/cases/${row.number}" class="stack">
  <input type="hidden" name="csrf" value="${csrf}">
  <input type="hidden" name="action" value="note">
  <label>${t(l, "Add a note")}<textarea name="body" rows="4" maxlength="8000" required></textarea></label>
  <p class="muted">${t(l, "Notes are internal: the customer never sees them. Do not paste passwords, keys or a customer's personal data.")}</p>
  <button type="submit">${t(l, "Add a note")}</button>
</form>`
    : ""
}`,
  );
}

type Route = { email: string | null; app: boolean; mailReady: boolean };

/** The live chat a case came from (livechat.ts), read and answered on the case's page. */
export type CaseChat = {
  /** The conversation, and its last message on this page; null: the case is not from a chat. */
  show(l: Lang, number: number): Promise<{ part: Html; last: number } | null>;
  /**
   * A person who had read up to `after` answered or solved the case. False when the customer wrote
   * more meanwhile: the case is then open again, and BlackArk hears of it.
   */
  answered(number: number, after: number, now: number): Promise<boolean>;
};

const DELIVERY: Record<Reply["email"], string> = {
  sent: "Emailed",
  failed: "Email failed",
  none: "In the app only",
};

/** BlackArk's replies to the customer, and the form for one more (Gap 3). */
function repliesSection(
  l: Lang,
  csrf: string,
  row: Case,
  answers: {
    replies: Reply[];
    route: Route;
    chat?: { last: number } | null;
    draft: Draft | null;
  },
  canWrite: boolean,
): Html {
  const { replies, route, draft } = answers;
  const emailWay = route.email && route.mailReady;
  const ways = [
    emailWay
      ? html`${t(l, "by email to")} <strong>${route.email}</strong>`
      : "",
    route.app ? html`${t(l, "in the customer's app (Help & support)")}` : "",
  ].filter((way) => way !== "");
  const greek = row.language === "el";
  return html`<h2>${t(l, "Replies to the customer")}</h2>
<ol class="timeline">${
    replies.length === 0
      ? html`<li>${t(l, "No replies yet.")}</li>`
      : replies.map(
          (reply) =>
            html`<li><time datetime="${reply.at}">${when(l, reply.at)}</time> ${authorName(l, reply.author)} · ${t(l, DELIVERY[reply.email])}${reply.emailed_to ? html` (${reply.emailed_to})` : ""}${reply.email === "none" || !route.app ? "" : html` · ${t(l, "and in the app")}`}<br>${reply.body.split("\n").map((line, index) => html`${index ? html`<br>` : ""}${line}`)}${reply.english ? html`<br><span class="muted">${t(l, "English copy")}:</span><br>${reply.english.split("\n").map((line, index) => html`${index ? html`<br>` : ""}${line}`)}` : ""}</li>`,
        )
  }</ol>
${
  !canWrite
    ? ""
    : ways.length === 0
      ? html`<p class="muted">${
          route.email && !route.mailReady
            ? t(
                l,
                "Replies by email are not switched on for this board yet, and this case did not come from the app. Answer the customer another way and add a note.",
              )
            : t(
                l,
                "This case has no email address and did not come from the app, so the board cannot reply. Answer the customer another way and add a note.",
              )
        }</p>`
      : html`${
          draft
            ? html`<p><strong>${t(l, "Draft: nothing was sent yet.")}</strong> ${authorName(l, draft.author)}, ${when(l, draft.at)}. ${t(l, "Read it, change it if needed, then send it or discard it.")}</p>
${draft.behind ? html`<p class="error" role="alert">${t(l, "The assistant had not read the customer's last message when it wrote this draft. Read it first.")}</p>` : ""}`
            : ""
        }
<form method="post" action="/cases/${row.number}" class="stack">
  <input type="hidden" name="csrf" value="${csrf}">
  ${draft ? html`<input type="hidden" name="draft" value="${draft.id}">` : ""}
  <input type="hidden" name="action" value="reply"><input type="hidden" name="after" value="${String(answers.chat?.last ?? 0)}">
  <label>${t(l, greek ? "Reply in Greek" : "Reply in English")}<textarea name="body" rows="${draft ? "12" : "6"}" maxlength="${MAX_REPLY}" required>${draft?.body ?? ""}</textarea></label>
  ${greek ? html`<label>${t(l, "English copy (comes first in the email)")}<textarea name="english" rows="${draft ? "12" : "6"}" maxlength="${MAX_REPLY}" required>${draft?.english ?? ""}</textarea></label>` : ""}
  <p class="muted">${t(l, "The customer sees this reply")} ${ways.map((way, index) => html`${index ? html` ${t(l, "and")} ` : ""}${way}`)}. ${t(l, "Write in plain words, in GCC English for the English. Never paste passwords, keys or another customer's data.")}</p>
  <button type="submit">${t(l, "Send the reply")}</button>
</form>
${
  draft
    ? html`<form method="post" action="/cases/${row.number}" class="inline">
  <input type="hidden" name="csrf" value="${csrf}">
  <input type="hidden" name="action" value="discard"><input type="hidden" name="draft" value="${draft.id}">
  <button type="submit" class="ghost danger">${t(l, "Discard the draft")}</button>
</form>`
    : ""
}`
}`;
}

/** The customer's 24/7 Priority Support, on each of their cases: active means priority. */
function support247Fact(l: Lang, order: SupportOrder | null): Html | string {
  if (!order) return "";
  const state =
    order.status === "active"
      ? html`<span class="tag bad">24/7</span> ${t(l, "Active: answer within 1 hour, any day, any time")}`
      : order.status === "past_due"
        ? html`${t(l, "Renewal payment failed: not active")}`
        : html`${t(l, "Cancelled: not active")}`;
  return html`<dt>${t(l, "24/7 Priority Support")}</dt><dd>${state} · ${t(l, "since")} ${when(l, order.started_at)}${order.case_number ? html` · <a href="/cases/${order.case_number}">${t(l, "order")} #${order.case_number}</a>` : ""}</dd>`;
}

// ---- Reading a form ----------------------------------------------------------------------------

function pick<T extends string>(
  values: readonly T[],
  value: string | null,
): T | null {
  return values.includes(value as T) ? (value as T) : null;
}

function issueNumber(value: string | null): number | null | "bad" {
  const text = (value ?? "").trim().replace(/^#/, "");
  if (!text) return null;
  return /^\d{1,7}$/.test(text) ? Number(text) : "bad";
}

// ---- The extension -----------------------------------------------------------------------------

export function casesExtension(
  sql: Sql,
  options: {
    githubRepo?: string;
    calendar?: Calendar;
    /** Sends replies by email (Graph, mail.ts); without it replies reach only the app. */
    mailer?: ReplyMailer | null;
    /** The live chats that became cases. */
    chat?: CaseChat;
  } = {},
): Extension {
  const repo = options.githubRepo ?? "amgadbarkat-ab/Ark-Agent";
  const mailer = options.mailer ?? null;
  const answersFor = async (row: Case, lang: Lang) => ({
    chat: (await options.chat?.show(lang, row.number)) ?? null,
    replies: await repliesOf(sql, row.number),
    route: await replyRoute(sql, row, mailer),
    support247: await latest247(sql, row.customer_id),
    wantsPerson: (await needingPerson(sql)).has(row.number),
    held: await heldMail(sql, row.number),
    draft: await draftOf(sql, row.number),
  });
  const calendar = options.calendar ?? {};
  return {
    async timeline(customerId): Promise<TimelineEvent[]> {
      return (await listCases(sql, { customerId })).map((row) => ({
        at: row.created_at,
        kind: "case",
        number: row.number,
        subject: row.subject,
        status: row.status,
      }));
    },

    async handle(context: Context) {
      const { url, frame, session, lang } = context;
      const method = context.request.method;
      const role = session.account.role;
      const path = url.pathname;
      if (path !== "/cases" && !path.startsWith("/cases/")) return null;
      if (!can(role, "cases.read")) return context.refuse();
      const canWrite = can(role, "cases.write");
      const form = context.form ?? new URLSearchParams();

      if (path === "/cases" && method === "GET") {
        const openOnly = url.searchParams.get("status") !== "all";
        await context.audit(
          "view",
          "cases",
          "ok",
          openOnly ? undefined : "all",
        );
        return respond(
          listPage(
            frame,
            await listCases(sql, { openOnly }),
            openOnly,
            context.now,
            repo,
            canWrite,
            new Set(
              (
                await sql.all<{ customer_id: string }>(
                  "SELECT DISTINCT customer_id FROM support_orders WHERE status = 'active'",
                )
              ).map((one) => one.customer_id),
            ),
            await needingPerson(sql),
            new Set(
              (await heldMail(sql))
                .filter((note) => note.waits)
                .map((note) => note.case_number),
            ),
            await draftedCases(sql),
          ),
        );
      }

      if (path === "/cases/new" && method === "GET") {
        if (!canWrite) return context.refuse();
        const customer = url.searchParams.get("customer") ?? "";
        return respond(
          newCasePage(
            frame,
            CUSTOMER_ID.test(customer) ? customer : "",
            await assignable(sql),
          ),
        );
      }

      if (path === "/cases" && method === "POST") {
        if (!canWrite) return context.refuse();
        const customer = (form.get("customer") ?? "").trim();
        const subject = (form.get("subject") ?? "").trim().slice(0, 200);
        const channel = pick(CHANNELS, form.get("channel"));
        const language = pick(LANGUAGES, form.get("language"));
        const priority = pick(PRIORITIES, form.get("priority"));
        const owner = form.get("owner") || null;
        const github = issueNumber(form.get("github"));
        const owners = await assignable(sql);
        const fail = async (message: string) => {
          await context.audit(
            "case.create",
            customer || null,
            "refused",
            message,
          );
          return respond(
            newCasePage(
              frame,
              CUSTOMER_ID.test(customer) ? customer : "",
              owners,
              t(lang, message),
            ),
            400,
          );
        };
        if (!CUSTOMER_ID.test(customer))
          return fail("That customer id is not valid.");
        if (!subject) return fail("Give the case a subject.");
        if (
          !channel ||
          !language ||
          !priority ||
          github === "bad" ||
          (owner && !owners.includes(owner))
        ) {
          return respond("", 400);
        }
        // The plan when the case is opened, from the check-ins: paid sets the SLA for urgent cases.
        const data = await context.snapshot<CheckinExport>("checkins");
        const known = data.value
          ? customerRows(data.value, context.now).find(
              (one) => one.customerId === customer,
            )
          : undefined;
        const plan: Plan = known?.plan === "paid" ? "paid" : "trial";
        const made = await openCase(
          sql,
          {
            customerId: customer,
            channel,
            language,
            priority,
            plan,
            subject,
            owner,
            githubIssue: github,
            note: form.get("note") ?? "",
          },
          session.account.username,
          context.now,
          calendar,
        );
        await context.audit(
          "case.create",
          `case:${made.number}`,
          "ok",
          `customer ${customer}, ${plan}, ${priority}${github ? `, github #${github}` : ""}`,
        );
        return redirect(`/cases/${made.number}`);
      }

      const one = path.match(/^\/cases\/(\d{1,9})$/);
      if (!one) return null;
      const row = await getCase(sql, Number(one[1]));
      if (!row) return null;

      if (method === "GET") {
        await context.audit("view", `case:${row.number}`);
        return respond(
          casePage(
            frame,
            row,
            await notes(sql, row.number),
            await assignable(sql),
            context.now,
            repo,
            canWrite,
            await answersFor(row, lang),
          ),
        );
      }

      if (!canWrite) return context.refuse();
      const action = form.get("action");
      const again = async (message: string, status: number) =>
        respond(
          casePage(
            frame,
            (await getCase(sql, row.number)) ?? row,
            await notes(sql, row.number),
            await assignable(sql),
            context.now,
            repo,
            canWrite,
            await answersFor(row, lang),
            message,
          ),
          status,
        );
      // The last chat message on the person's screen: one the customer wrote after it is not answered.
      const after = Number(form.get("after") ?? 0);
      const chatAnswered = async () =>
        !options.chat ||
        (Number.isSafeInteger(after) &&
          (await options.chat.answered(row.number, after, context.now)));
      if (action === "reply") {
        const words = readReply(
          row.language,
          form.get("body") ?? "",
          form.get("english") ?? "",
        );
        if (!words)
          return again(
            t(
              lang,
              row.language === "el"
                ? "Write the reply in Greek and its English copy."
                : "Write the reply.",
            ),
            400,
          );
        // The draft this reply began as, for the log; the words that go out are those in the box.
        const given = form.get("draft") ?? "";
        const draft = given ? await draftOf(sql, row.number) : null;
        const its = draft?.id === given ? draft : null;
        // A browser sends its own line ends.
        const plain = (text: string | null) =>
          (text ?? "").replace(/\r\n/g, "\n");
        const outcome = await replyToCase(
          sql,
          mailer,
          row,
          session.account.username,
          words,
          context.now,
        );
        if (!outcome) {
          await context.audit(
            "case.reply",
            `case:${row.number}`,
            "refused",
            "no way to reach the customer",
          );
          return again(
            t(lang, "The board has no way to reach this customer."),
            409,
          );
        }
        await context.audit(
          "case.reply",
          `case:${row.number}`,
          outcome.reply ? "ok" : "refused",
          its
            ? `${outcome.detail}, from ${its.author}'s draft, ${its.body === plain(words.body) && (its.english ?? "") === plain(words.english) ? "unchanged" : "changed"}`
            : outcome.detail,
        );
        if (outcome.reply && its)
          await sql.run("DELETE FROM case_drafts WHERE id = ?", its.id);
        // The same reply again was not sent, so it answers nothing.
        const settled = !outcome.reply || (await chatAnswered());
        if (outcome.reply?.email === "failed")
          return again(
            t(
              lang,
              "The email could not be sent. The reply is kept and shown in the app if the case came from there; check the board's mail settings, then answer the customer another way if needed.",
            ),
            502,
          );
        if (!settled)
          return again(
            t(
              lang,
              "Your reply was sent. The customer wrote meanwhile: read the chat and answer again.",
            ),
            409,
          );
        return redirect(`/cases/${row.number}`);
      }
      if (action === "discard") {
        const gone = await sql.run(
          "DELETE FROM case_drafts WHERE case_number = ? AND id = ?",
          row.number,
          form.get("draft") ?? "",
        );
        await context.audit(
          "case.draft-discarded",
          `case:${row.number}`,
          gone.changes ? "ok" : "refused",
        );
        return redirect(`/cases/${row.number}`);
      }
      if (action === "note") {
        const body = (form.get("body") ?? "").trim();
        if (!body) return respond("", 400);
        await addNote(
          sql,
          row.number,
          session.account.username,
          body,
          context.now,
        );
        await context.audit(
          "case.note",
          `case:${row.number}`,
          "ok",
          `${body.length} characters`,
        );
        return redirect(`/cases/${row.number}`);
      }
      if (action === "update") {
        const status = pick(STATUSES, form.get("status"));
        const priority = pick(PRIORITIES, form.get("priority"));
        const plan = form.has("plan")
          ? pick(PLANS, form.get("plan"))
          : row.plan;
        const owner = form.get("owner") || null;
        const github = issueNumber(form.get("github"));
        if (
          !status ||
          !priority ||
          !plan ||
          github === "bad" ||
          (owner && !(await assignable(sql)).includes(owner))
        ) {
          return respond("", 400);
        }
        const changed = await changeCase(
          sql,
          row,
          { status, priority, plan, owner, githubIssue: github },
          context.now,
          calendar,
        );
        if (changed.length)
          await context.audit(
            "case.update",
            `case:${row.number}`,
            "ok",
            changed.join(", "),
          );
        if (
          // "waiting" too: it says that the customer has their answer.
          ["waiting", "solved", "closed"].includes(status) &&
          !(await chatAnswered())
        )
          return again(
            t(
              lang,
              "Still open: the customer wrote meanwhile. Read the chat and answer.",
            ),
            409,
          );
        return redirect(`/cases/${row.number}`);
      }
      return respond("", 400);
    },
  };
}
