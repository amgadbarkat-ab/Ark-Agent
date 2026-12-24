-- Emails that were not sent, or had no clear answer (v0.1.80): one row each, for a day, for the Control
-- Board's count. Which of the two and when; never whom it was for or what it said.
CREATE TABLE IF NOT EXISTS mail_failures (kind TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_failures_at ON mail_failures (at);
