-- What the Worker keeps that the PHP kept elsewhere (Move 2).

-- The admin page's sessions (PHP kept them as files): a SHA-256 of the cookie, never the cookie,
-- its CSRF token, whether it is signed in, and when it was last used (24 minutes of idle life).
CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  csrf TEXT NOT NULL,
  signed_in INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);

-- When each housekeeping job last ran (the retention sweep, task #24), so a check-in runs it at most
-- once an hour; the Cron Trigger runs it every night as well. The PHP keeps the same table.
CREATE TABLE IF NOT EXISTS maintenance (
  name TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

-- Stripe events whose handling started and has not finished; finished ones are in stripe_events. One
-- that was cut off is handled again when Stripe sends it again.
CREATE TABLE IF NOT EXISTS stripe_events_open (event_id TEXT PRIMARY KEY, at INTEGER NOT NULL);

-- Automatic top-ups that were started and have no invoice at Stripe yet.
CREATE TABLE IF NOT EXISTS topup_open (customer_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
