-- Emails that were not sent, or had no clear answer (v0.1.81): one row each, for a day, for the Control
-- Board's counts. Which kind and when; never whom it was for or what it said.
CREATE TABLE IF NOT EXISTS mail_failures (kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_failures_at ON mail_failures (at);
-- Every email handed to Microsoft in the last day, for the most it may be in a minute, an hour and a day:
-- 'trial' or 'other', and when.
CREATE TABLE IF NOT EXISTS mail_sends (kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_sends_at ON mail_sends (at);
