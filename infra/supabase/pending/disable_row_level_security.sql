-- Undoes enable_row_level_security.sql. No data changes; the policies stay, unused.
DO $disable$
DECLARE
  name text;
BEGIN
  FOR name IN SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'forge'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE forge.%I DISABLE ROW LEVEL SECURITY', name);
  END LOOP;
END
$disable$;
