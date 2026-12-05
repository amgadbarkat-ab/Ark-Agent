-- Security Engineer, 5 Dec 2026 (B1, re-check M1): every shell command waits for a person by default.
-- A deployment whose administrator saved the rules before this keeps its own rules, and the built-in
-- default does not reach it; so the shell rule is added to a saved rule set here, once, on upgrade.
-- An administrator who removes it afterwards keeps it removed: this migration never runs again.
UPDATE "action_policy"
SET "approve" = array_append("approve", 'intent == "run_command"')
WHERE NOT ('intent == "run_command"' = ANY ("approve"));
