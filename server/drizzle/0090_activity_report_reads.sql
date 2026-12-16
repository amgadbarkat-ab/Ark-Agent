-- The built-in Activity report may read the deployment's own trail (Amgad, 16 Dec 2026), for an
-- administrator's runs only (the route refuses anybody else). Once, on installs that already have it;
-- a new install gets the same when the build first adds it. Nothing is inserted where the component is
-- not there yet, where it is already allowed, or where an administrator once switched that read off.
INSERT INTO "component_functions" ("component_name", "function_name", "granted_by")
SELECT c."name", f.fn, 'ArkAgent (built in)'
FROM "components" c, (VALUES ('botActivity'), ('recentRefusals')) AS f(fn)
WHERE c."name" = 'showActivityReport'
  AND NOT EXISTS (
    SELECT 1 FROM "audit_events" a
    WHERE a."event_type" = 'component.function_revoked'
      AND a."target_id" = c."name"
      AND a."payload"->>'function' = f.fn
  )
ON CONFLICT DO NOTHING;
