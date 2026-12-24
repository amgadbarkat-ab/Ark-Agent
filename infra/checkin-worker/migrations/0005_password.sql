-- A code to set a new password (v0.1.80): one row per email sent, for a day, for the daily limits. The
-- address only as a keyed hash; the code never.
CREATE TABLE IF NOT EXISTS password_mails (customer_id TEXT NOT NULL, install_id TEXT NOT NULL, email_hash TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS password_mails_at ON password_mails (at);
