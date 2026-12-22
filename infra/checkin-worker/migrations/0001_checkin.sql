-- blackark.uk's check-in on D1: exactly the tables, columns (in the same order), indexes and triggers
-- the PHP made in its SQLite file (infra/blackark-checkin/checkin/lib.php and each endpoint), so a
-- copy of that file loads as it is and test.sh reads the same columns. Applied once by COO:
--   npx --yes wrangler@4.20.0 d1 migrations apply blackark-checkin --remote

-- Check-ins (#109; the counts from v0.1.49).
CREATE TABLE IF NOT EXISTS installs (
  install_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL,
  days_left INTEGER NOT NULL,
  ends_at TEXT,
  employees INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  checkins INTEGER NOT NULL DEFAULT 1,
  people INTEGER,
  active_people_7d INTEGER,
  conversations_7d INTEGER,
  phone_line INTEGER,
  os TEXT,
  -- 17 Dec 2026: 'old' or 'new', the key that signed the licence it last proved itself with.
  licence_key TEXT
);
CREATE INDEX IF NOT EXISTS installs_customer ON installs (customer_id);

-- Wrong admin passwords, per keyed address, for 15 minutes.
CREATE TABLE IF NOT EXISTS login_failures (at INTEGER NOT NULL, address TEXT NOT NULL DEFAULT '');

-- Paid licences from Stripe (v0.1.44), one row per subscription, and every key ever issued.
CREATE TABLE IF NOT EXISTS licenses (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT,
  session_id TEXT,
  plan TEXT,
  seats INTEGER,
  addons TEXT,
  period_end INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  license_key TEXT,
  valid_until TEXT,
  updated_at TEXT NOT NULL,
  max_agents INTEGER,
  stripe_customer TEXT,
  held INTEGER NOT NULL DEFAULT 0,
  session_at INTEGER,
  -- 'worker' once the licence signer signed the key; when renew/ may next ask it to sign again.
  signer TEXT,
  signer_retry_at INTEGER
);
CREATE INDEX IF NOT EXISTS licenses_session ON licenses (session_id);
CREATE INDEX IF NOT EXISTS licenses_customer ON licenses (customer_id);
CREATE TABLE IF NOT EXISTS licenses_issued (
  license_key TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS licenses_issued_customer ON licenses_issued (customer_id);
CREATE TRIGGER IF NOT EXISTS licenses_issued_keep AFTER UPDATE OF license_key ON licenses
  WHEN NEW.license_key IS NOT NULL AND NEW.customer_id IS NOT NULL
  BEGIN INSERT OR IGNORE INTO licenses_issued (license_key, customer_id) VALUES (NEW.license_key, NEW.customer_id); END;
CREATE TABLE IF NOT EXISTS stripe_events (event_id TEXT PRIMARY KEY, received_at TEXT NOT NULL);

-- The licence signer's last confirmation and add-on grant per install, re-sent before asking again.
CREATE TABLE IF NOT EXISTS signer_grants (
  install_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  signed TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (install_id, kind)
);

-- Prepaid phone balance (v0.1.47) and its ledger; phone usage for Stripe's meters (v0.1.49).
CREATE TABLE IF NOT EXISTS phone_accounts (
  customer_id TEXT PRIMARY KEY,
  balance_mils INTEGER NOT NULL DEFAULT 0,
  email TEXT,
  country TEXT,
  low_notified_at TEXT,
  auto_topup INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT,
  auto_topup_at TEXT,
  updated_at TEXT NOT NULL,
  auto_topup_failed_at TEXT,
  auto_topup_failure TEXT
);
CREATE TABLE IF NOT EXISTS phone_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL,
  ref TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  mils INTEGER NOT NULL,
  written_off_mils INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_ledger_customer ON phone_ledger (customer_id, id);
CREATE TABLE IF NOT EXISTS meter_events (
  identifier TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS meter_events_waiting ON meter_events (sent_at, at);

-- Licence keys and activation codes that proved a check-in (16 Dec 2026): what each grants.
CREATE TABLE IF NOT EXISTS licences_seen (
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  plan TEXT,
  seats INTEGER,
  max_agents INTEGER,
  addons TEXT,
  valid_until TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  PRIMARY KEY (customer_id, kind)
);

-- Self-serve trials (v0.1.58).
CREATE TABLE IF NOT EXISTS selfserve_trials (
  email_key TEXT PRIMARY KEY, email TEXT NOT NULL, install_id TEXT NOT NULL, domain TEXT, customer_id TEXT NOT NULL,
  name TEXT NOT NULL, company TEXT NOT NULL, code TEXT NOT NULL, issued_at INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS selfserve_trials_install ON selfserve_trials (install_id);
CREATE INDEX IF NOT EXISTS selfserve_trials_domain ON selfserve_trials (domain);
CREATE TABLE IF NOT EXISTS selfserve_pending (
  email_key TEXT PRIMARY KEY, install_id TEXT NOT NULL, name TEXT NOT NULL, company TEXT NOT NULL,
  code_hash TEXT NOT NULL, sent_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
  codes INTEGER NOT NULL DEFAULT 0, day_from INTEGER NOT NULL);

-- Ark Private Server orders, more phone numbers, 24/7 support, the phone add-on bought in the app.
CREATE TABLE IF NOT EXISTS private_servers (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  session_id TEXT,
  ordered_at INTEGER NOT NULL,
  paid_until INTEGER,
  base_url TEXT,
  model TEXT,
  api_key TEXT,
  ready_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS private_servers_customer ON private_servers (customer_id, ordered_at);
CREATE TABLE IF NOT EXISTS phone_numbers (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  session_id TEXT,
  ordered_at INTEGER NOT NULL,
  paid_until INTEGER,
  number TEXT,
  line_token TEXT,
  install_id TEXT,
  ready_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_numbers_customer ON phone_numbers (customer_id, ordered_at);
CREATE TABLE IF NOT EXISTS support_plans (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  session_id TEXT,
  started_at INTEGER NOT NULL,
  paid_until INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS support_plans_customer ON support_plans (customer_id, started_at);
CREATE TABLE IF NOT EXISTS phone_addons (
  customer_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  subscription_id TEXT,
  item_id TEXT,
  session_id TEXT,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_addons_subscription ON phone_addons (subscription_id);

-- Limits on requests (an hour or a day) and nonces taken once (15 minutes).
CREATE TABLE IF NOT EXISTS renew_requests (install_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS renew_requests_install ON renew_requests (install_id, at);
CREATE TABLE IF NOT EXISTS request_log (kind TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS request_log_who ON request_log (kind, who, at);
CREATE TABLE IF NOT EXISTS export_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS board_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_copy_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS support_requests (install_id TEXT NOT NULL, request_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (install_id, request_id));
CREATE TABLE IF NOT EXISTS support_unverified (install_id TEXT NOT NULL, request_id TEXT NOT NULL, address_hash TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (install_id, request_id));
CREATE TABLE IF NOT EXISTS chat_unverified (address_hash TEXT NOT NULL, install_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (address_hash, install_id));
CREATE TABLE IF NOT EXISTS support_reply_reads (install_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS servers_requests (install_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS priority_requests (install_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_requests (install_id TEXT NOT NULL, at INTEGER NOT NULL);

-- What waits for the Control Board, and blackark.uk's own log of the board's changes.
CREATE TABLE IF NOT EXISTS board_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, body TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS board_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL
);

-- The Control Board's off-site audit copy: append-only.
CREATE TABLE IF NOT EXISTS audit_copy (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT,
  role TEXT,
  action TEXT NOT NULL,
  target TEXT,
  outcome TEXT NOT NULL,
  detail TEXT,
  prev_hash TEXT NOT NULL UNIQUE,
  hash TEXT NOT NULL UNIQUE,
  received_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_copy_no_update BEFORE UPDATE ON audit_copy
  BEGIN SELECT RAISE(ABORT, 'the audit copy is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_copy_no_delete BEFORE DELETE ON audit_copy
  BEGIN SELECT RAISE(ABORT, 'the audit copy is append-only'); END;

-- Staff sub-profiles.
CREATE TABLE IF NOT EXISTS subprofile_plans (
  customer_id TEXT PRIMARY KEY,
  subscription_id TEXT,
  item_id TEXT,
  session_id TEXT,
  paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'none',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS subprofile_free (
  customer_id TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS team_asked (customer_id TEXT PRIMARY KEY, quantity INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_bindings (customer_id TEXT PRIMARY KEY, install_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_changes (customer_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_digests (customer_id TEXT PRIMARY KEY, digest TEXT NOT NULL, at INTEGER NOT NULL);
