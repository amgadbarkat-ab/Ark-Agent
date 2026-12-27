/**
 * The board's own tables, in D1 (SQLite). It keeps only what the board needs:
 * - staff accounts and how each signs in;
 * - sessions, setup links and sign-in challenges;
 * - recent sign-in failures and the audit log;
 * - support cases and live chats;
 * - the latest snapshot of each source, fetched by the Cron Trigger.
 *
 * No passwords: the first factor is Cloudflare Access or a passkey, and the second is always the
 * board's TOTP.
 *
 * `migrate` is idempotent (CREATE … IF NOT EXISTS). On Cloudflare the same statements run once,
 * from `schema.sql` (written by `bun cli.ts schema`), through `wrangler d1 execute`.
 */
import type { Sql } from "./sql";

export const ROLES = ["owner", "admin", "support", "read-only"] as const;
export type Role = (typeof ROLES)[number];

export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'support', 'read-only')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'disabled')),
    access_email TEXT UNIQUE COLLATE NOCASE,
    totp_secret TEXT,
    totp_last_step INTEGER NOT NULL DEFAULT -1,
    created_at TEXT NOT NULL,
    created_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS passkeys (
    credential_id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,
    algorithm INTEGER NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    purpose TEXT NOT NULL CHECK (purpose IN ('register', 'sign-in')),
    challenge TEXT NOT NULL,
    account_id INTEGER,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  )`,
  // When a session's person last proved again who they are (a table of its own: `migrate` only adds).
  `CREATE TABLE IF NOT EXISTS session_checks (
    token_hash TEXT PRIMARY KEY REFERENCES sessions (token_hash) ON DELETE CASCADE,
    at INTEGER NOT NULL
  )`,
  // Read-only keys (keys.ts): the SHA-256 only, and how often each was used this hour.
  `CREATE TABLE IF NOT EXISTS read_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    ended_at INTEGER,
    last_used_at INTEGER,
    used_hour INTEGER NOT NULL,
    used INTEGER NOT NULL
  )`,
  // Keys for support cases (keys.ts, assistant-cases.ts): a table of their own, so neither kind is ever
  // found where the other is looked for. The SHA-256 only, and this hour's readings and writings.
  `CREATE TABLE IF NOT EXISTS case_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    ended_at INTEGER,
    last_used_at INTEGER,
    read_hour INTEGER NOT NULL DEFAULT 0,
    reads INTEGER NOT NULL DEFAULT 0,
    write_hour INTEGER NOT NULL DEFAULT 0,
    writes INTEGER NOT NULL DEFAULT 0
  )`,
  // Cases whose customer asked the support assistant for a person: from then on a person answers.
  `CREATE TABLE IF NOT EXISTS case_needs_person (
    case_number INTEGER PRIMARY KEY REFERENCES cases (number),
    at TEXT NOT NULL
  )`,
  // What opens one support case to the assistant for an hour (assistant-cases.ts): the SHA-256 only. One
  // for each case, so a new one ends the one before; and it ends when the case is closed.
  `CREATE TABLE IF NOT EXISTS case_access (
    case_number INTEGER PRIMARY KEY REFERENCES cases (number),
    token_hash TEXT NOT NULL UNIQUE,
    key_id INTEGER NOT NULL REFERENCES case_keys (id),
    expires_at INTEGER NOT NULL
  )`,
  // The board's own settings, each as an owner last set it. A setting with no row is off.
  `CREATE TABLE IF NOT EXISTS board_settings (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    changed_by TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS setup_links (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    totp_secret TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  // "name:<user>" or "ip:<sha-256 of the address>", for 15 minutes.
  `CREATE TABLE IF NOT EXISTS login_failures (
    key TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures (key, at)",
  // The audit log: append-only. The board never issues UPDATE or DELETE on it, and the triggers
  // refuse both; each row carries the SHA-256 of the one before, so a changed row shows.
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT,
    role TEXT,
    action TEXT NOT NULL,
    target TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
    detail TEXT,
    prev_hash TEXT NOT NULL UNIQUE,
    hash TEXT NOT NULL
  )`,
  `CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
    BEGIN SELECT RAISE(ABORT, 'The audit log is append-only.'); END`,
  `CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
    BEGIN SELECT RAISE(ABORT, 'The audit log is append-only.'); END`,
  // How far the off-site copy of the audit log has got.
  `CREATE TABLE IF NOT EXISTS audit_copies (
    destination TEXT PRIMARY KEY,
    last_id INTEGER NOT NULL,
    last_hash TEXT NOT NULL,
    at TEXT NOT NULL
  )`,
  // The latest answer of each source, written by the Cron Trigger and read by the pages.
  `CREATE TABLE IF NOT EXISTS snapshots (
    source TEXT PRIMARY KEY,
    body TEXT,
    fetched_at INTEGER,
    error TEXT,
    checked_at INTEGER NOT NULL,
    ms INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS cases (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('in-app', 'email')),
    language TEXT NOT NULL CHECK (language IN ('el', 'en')),
    priority TEXT NOT NULL CHECK (priority IN ('urgent', 'normal')),
    plan TEXT NOT NULL CHECK (plan IN ('trial', 'paid')),
    status TEXT NOT NULL CHECK (status IN ('new', 'open', 'waiting', 'solved', 'closed')),
    subject TEXT NOT NULL,
    owner TEXT,
    github_issue INTEGER,
    sla_due_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    source_ref TEXT UNIQUE
  )`,
  "CREATE INDEX IF NOT EXISTS cases_customer ON cases (customer_id, number)",
  `CREATE TRIGGER IF NOT EXISTS case_access_closed AFTER UPDATE OF status ON cases WHEN NEW.status = 'closed'
    BEGIN DELETE FROM case_access WHERE case_number = NEW.number; END`,
  `CREATE TABLE IF NOT EXISTS case_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_number INTEGER NOT NULL REFERENCES cases (number),
    at TEXT NOT NULL,
    author TEXT NOT NULL,
    body TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS case_notes_case ON case_notes (case_number, id)",
  `CREATE TRIGGER IF NOT EXISTS case_notes_no_update BEFORE UPDATE ON case_notes
    BEGIN SELECT RAISE(ABORT, 'Notes are kept as written.'); END`,
  `CREATE TRIGGER IF NOT EXISTS case_notes_no_delete BEFORE DELETE ON case_notes
    BEGIN SELECT RAISE(ABORT, 'Notes are kept as written.'); END`,
  // Forms already sent from the Manage page (manage.ts), so each is taken once.
  `CREATE TABLE IF NOT EXISTS manage_forms (
    once TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  )`,
  // What was approved from a request link (request-links.ts), by its form's one-time token: one row is one
  // request to blackark.uk, whatever is pressed again. `days`: by how much a licence was made longer.
  `CREATE TABLE IF NOT EXISTS link_requests (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    approver TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    what TEXT NOT NULL,
    until TEXT NOT NULL,
    days INTEGER NOT NULL,
    signs INTEGER NOT NULL,
    summary TEXT NOT NULL,
    why TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('running', 'done', 'refused', 'unclear')),
    answer TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS link_requests_customer ON link_requests (customer_id, at)",
  `CREATE TABLE IF NOT EXISTS intake_nonces (
    nonce TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  )`,
  // Of each mail on a case (intake.ts), as it was when it arrived: whether the support assistant may have
  // it (`held` is null), or why it waits for a person. Mail with no row arrived before this was kept.
  `CREATE TABLE IF NOT EXISTS case_mail_checks (
    note_id INTEGER PRIMARY KEY REFERENCES case_notes (id),
    held TEXT CHECK (held IN ('other-address', 'check-failed', 'check-unclear'))
  )`,
  // How a case's customer can be answered (replies.ts): the install it came from, for the app, and
  // an email address, for mail. New tables, so a running board needs no table rebuilt.
  `CREATE TABLE IF NOT EXISTS case_reach (
    case_number INTEGER PRIMARY KEY REFERENCES cases (number),
    install_id TEXT,
    email TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS case_reach_install ON case_reach (install_id)",
  `CREATE TABLE IF NOT EXISTS case_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_number INTEGER NOT NULL REFERENCES cases (number),
    at TEXT NOT NULL,
    author TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('el', 'en')),
    body TEXT NOT NULL,
    english TEXT,
    emailed_to TEXT,
    email TEXT NOT NULL CHECK (email IN ('sent', 'failed', 'none'))
  )`,
  "CREATE INDEX IF NOT EXISTS case_replies_case ON case_replies (case_number, id)",
  // One claim per reply being sent: the same words from the same person on the same case within 2
  // minutes are a repeat (a double click), sent once. The primary key makes the claim atomic.
  `CREATE TABLE IF NOT EXISTS case_reply_claims (
    case_number INTEGER NOT NULL,
    digest TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (case_number, digest)
  )`,
  // What the support assistant wrote (assistant-cases.ts), by the id it gave each reply and note: the
  // primary key makes each id one, for ever. No words: their digest, and the answer it was given.
  `CREATE TABLE IF NOT EXISTS assistant_writes (
    id TEXT PRIMARY KEY,
    key_id INTEGER NOT NULL REFERENCES case_keys (id),
    case_number INTEGER NOT NULL REFERENCES cases (number),
    kind TEXT NOT NULL CHECK (kind IN ('reply', 'note')),
    digest TEXT NOT NULL,
    at INTEGER NOT NULL,
    status INTEGER,
    answer TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS assistant_writes_case ON assistant_writes (case_number, kind, at)",
  "CREATE INDEX IF NOT EXISTS assistant_writes_at ON assistant_writes (kind, at)",
  // The support assistant's answer to a case, until a person sends it, changed or not, or discards it: one
  // for each case, the newest. `after`: the last note the assistant had read, so that a message it does
  // not know shows. A closed case has none.
  `CREATE TABLE IF NOT EXISTS case_drafts (
    case_number INTEGER PRIMARY KEY REFERENCES cases (number),
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    english TEXT,
    after INTEGER NOT NULL
  )`,
  // The case's last note when the assistant last read it.
  `CREATE TABLE IF NOT EXISTS case_read_to (
    case_number INTEGER PRIMARY KEY REFERENCES cases (number),
    note INTEGER NOT NULL
  )`,
  `CREATE TRIGGER IF NOT EXISTS case_drafts_closed AFTER UPDATE OF status ON cases WHEN NEW.status = 'closed'
    BEGIN DELETE FROM case_drafts WHERE case_number = NEW.number; END`,
  // 24/7 Priority Support orders (orders.ts), one per Stripe subscription, each with its board case.
  `CREATE TABLE IF NOT EXISTS support_orders (
    subscription_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    name TEXT,
    company TEXT,
    email TEXT,
    licence TEXT,
    started_at TEXT NOT NULL,
    paid_until TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled')),
    case_number INTEGER REFERENCES cases (number),
    updated_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS support_orders_customer ON support_orders (customer_id, status)",
  // Staff sub-profiles (orders.ts): the paid number per customer's Stripe subscription, and its case.
  `CREATE TABLE IF NOT EXISTS subprofile_orders (
    subscription_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled')),
    case_number INTEGER REFERENCES cases (number),
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // The phone answering add-on bought in the app (orders.ts, 15 Dec 2026): one per customer, its case.
  `CREATE TABLE IF NOT EXISTS phone_addon_orders (
    customer_id TEXT PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('item', 'subscription')),
    subscription_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled', 'failed')),
    case_number INTEGER REFERENCES cases (number),
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // Live support chats (livechat.ts): one open chat per person of an install, and its messages. The
  // customer's words are deleted a week after the chat is closed.
  `CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    install_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    person TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('el', 'en')),
    plan TEXT NOT NULL CHECK (plan IN ('trial', 'paid', 'none')),
    app_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    waiting INTEGER NOT NULL,
    notified_at TEXT,
    ticket_hash TEXT UNIQUE,
    ticket_at TEXT,
    case_number INTEGER REFERENCES cases (number),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS chats_one_open ON chats (install_id, customer_id, person) WHERE status = 'open'",
  "CREATE INDEX IF NOT EXISTS chats_install ON chats (install_id, created_at)",
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL REFERENCES chats (id),
    client_id TEXT NOT NULL,
    at TEXT NOT NULL,
    sender TEXT NOT NULL CHECK (sender IN ('customer', 'assistant', 'staff')),
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    UNIQUE (chat_id, client_id)
  )`,
  // "Train your agents" (training.ts). The package is in the bucket under package_key; the goal, context
  // and names come out of it and are emptied with it, a week after the subscription ends.
  `CREATE TABLE IF NOT EXISTS training_orders (
    subscription_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    agents INTEGER NOT NULL,
    payment TEXT NOT NULL CHECK (payment IN ('active', 'past_due', 'ending', 'ended')),
    stage TEXT NOT NULL CHECK (stage IN ('ordered', 'received', 'training', 'delivered')),
    ordered_at TEXT NOT NULL,
    paid_until TEXT,
    ended_at TEXT,
    goal TEXT,
    context TEXT,
    months INTEGER,
    agent_names TEXT,
    package_key TEXT,
    package_bytes INTEGER,
    received_at TEXT,
    agreed_version TEXT,
    agreed_at TEXT,
    deleted_at TEXT,
    case_number INTEGER REFERENCES cases (number),
    updated_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS training_orders_customer ON training_orders (customer_id, ordered_at)",
  // The email that tells BlackArk a chat waits for a person: owed until `sent_at`, and again while the
  // customer still waits.
  `CREATE TABLE IF NOT EXISTS chat_alerts (
    chat_id INTEGER PRIMARY KEY REFERENCES chats (id),
    at TEXT NOT NULL,
    why TEXT NOT NULL,
    sent_at TEXT
  )`,
  // Each customer's team as their app last sent it: administrator and sub-profiles.
  `CREATE TABLE IF NOT EXISTS customer_teams (
    customer_id TEXT PRIMARY KEY,
    members TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TRIGGER IF NOT EXISTS case_replies_no_update BEFORE UPDATE ON case_replies
    BEGIN SELECT RAISE(ABORT, 'Replies are kept as sent.'); END`,
  `CREATE TRIGGER IF NOT EXISTS case_replies_no_delete BEFORE DELETE ON case_replies
    BEGIN SELECT RAISE(ABORT, 'Replies are kept as sent.'); END`,
];

export async function migrate(sql: Sql): Promise<void> {
  for (const statement of SCHEMA) await sql.run(statement);
}

/** The schema as one file for `wrangler d1 execute --file`. */
export function schemaFile(): string {
  return `${SCHEMA.map((statement) => `${statement.replace(/\s+/g, " ").trim()};`).join("\n")}\n`;
}
