-- The built-in Activity report may read the deployment's own trail (Amgad, 16 Dec 2026). Once, on
-- installs that already have it; a new install gets the same when the build first adds it. Nothing is
-- inserted where an administrator already decided, or where the component is not there yet.
INSERT INTO "component_functions" ("component_name", "function_name", "granted_by")
SELECT "name", f.fn, 'ArkAgent (built in)'
FROM "components", (VALUES ('botActivity'), ('recentRefusals')) AS f(fn)
WHERE "name" = 'showActivityReport'
ON CONFLICT DO NOTHING;
