-- Second half of lift-record-links.sql: puts every link back once the rows are loaded. Links that were already checked
-- are checked again here; the others go back as they were (NOT VALID: new rows only).
SET search_path TO '';
DO $$
DECLARE link record;
BEGIN
  FOR link IN SELECT child, name, definition FROM pg_temp.forge_restore_links ORDER BY child, name LOOP
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', link.child, link.name, link.definition);
  END LOOP;
END $$;
RESET search_path;
