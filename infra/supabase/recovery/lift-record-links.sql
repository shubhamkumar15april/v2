-- First step of a restore (apps/web/scripts/backup.mjs), in its one transaction: takes the links between records off, so
-- the tables can be loaded in any order and an old row whose link was already broken cannot stop a recovery.
-- restore-record-links.sql puts back exactly what this wrote down.
SET search_path TO '';
CREATE TEMP TABLE forge_restore_links ON COMMIT DROP AS
SELECT c.conrelid::regclass::text AS child, c.conname::text AS name, pg_get_constraintdef(c.oid) AS definition
FROM pg_catalog.pg_constraint c
WHERE c.contype = 'f' AND c.connamespace = 'forge'::regnamespace;

DO $$
DECLARE link record;
BEGIN
  FOR link IN SELECT child, name FROM pg_temp.forge_restore_links LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', link.child, link.name);
  END LOOP;
END $$;
RESET search_path;
