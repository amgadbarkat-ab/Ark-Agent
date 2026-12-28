-- Answers that came before this update were on Help & support already: they are not told as new.
INSERT INTO "support_seen" ("user_id", "thing", "seen_at")
SELECT DISTINCT "user_id", 'case:' || "case_number", now() FROM "support_requests" WHERE "case_number" IS NOT NULL
ON CONFLICT DO NOTHING;
