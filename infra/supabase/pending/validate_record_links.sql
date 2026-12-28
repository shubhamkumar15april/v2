-- Checks the rows that were already there when 20261228090000_record_links.sql was applied. Safe to run again.
-- Run it in a quiet hour after that update: it reads the tables and changes no records. A link whose old rows are all
-- right becomes fully enforced; the others are listed, stay enforced for new rows, and can be looked at one by one.
DO $$
DECLARE
  link record;
  bad int := 0;
BEGIN
  FOR link IN
    SELECT conrelid::regclass AS child, conname FROM pg_constraint
    WHERE contype = 'f' AND NOT convalidated AND connamespace = 'forge'::regnamespace
    ORDER BY conrelid::regclass::text, conname
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', link.child, link.conname);
    EXCEPTION WHEN foreign_key_violation THEN
      bad := bad + 1;
      RAISE WARNING '% has old rows that break %: %', link.child, link.conname, SQLERRM;
    END;
  END LOOP;
  RAISE NOTICE 'Links with old rows to look at: %', bad;
END $$;
