-- Switches row-level security on for schema forge. Before it: migration 20261229093000, and FORGE_ROW_SECURITY=on in
-- every running copy of the application and the worker (without it they send no scope and would see nothing).
-- To undo: disable_row_level_security.sql, which takes effect at once.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $enable$
DECLARE
  -- The role catalogue, the same for everybody and written by nobody but the owner, and the .NET hosts' own key ring.
  shared constant text[] := ARRAY['roles', 'permissions', 'role_permissions', 'data_protection_keys'];
  missing text;
  name text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO missing
  FROM pg_class c
  WHERE c.relnamespace = 'forge'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> ALL (shared)
    AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'These tables have no policy and would be closed to the application: %', missing;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'forge_runtime' AND (r.rolbypassrls OR r.rolsuper))
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
      WHERE c.relnamespace = 'forge'::regnamespace AND r.rolname = 'forge_runtime') THEN
    RAISE EXCEPTION 'forge_runtime bypasses row-level security, so switching it on would protect nothing';
  END IF;
  IF EXISTS (SELECT 1 FROM forge.branches WHERE organization_id IS NULL)
    OR EXISTS (SELECT 1 FROM forge.user_branches ub JOIN forge.branches b ON b.id = ub.branch_id
      WHERE NOT EXISTS (SELECT 1 FROM forge.organization_memberships m
        WHERE m.user_id = ub.user_id AND m.organization_id = b.organization_id)) THEN
    RAISE EXCEPTION 'A branch has no organization, or somebody has a branch but no membership of its organization, and would disappear. Run the backfill (migration 20261229091000) first';
  END IF;
  FOR name IN SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'forge'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> ALL (shared)
  LOOP
    EXECUTE format('ALTER TABLE forge.%I ENABLE ROW LEVEL SECURITY', name);
  END LOOP;
END
$enable$;
COMMIT;
