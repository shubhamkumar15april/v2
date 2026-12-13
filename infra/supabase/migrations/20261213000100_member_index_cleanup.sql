-- Member index cleanup (docs/migration/DataAndJobs.md, D1 + D2).
--
-- 1. members had two identical GIN trigram indexes on each of first_name, last_name, email, phone and
--    member_code (ix_members_*_trgm and "IX_members_*"). No query searches those columns with ILIKE:
--    every member search uses search_text, which keeps its own trigram index. Measured on PostgreSQL 17
--    (20k members): ~35 MB of index storage and ~50% of member insert/update time.
-- 2. The duplicate-phone check (members.ts phoneConflict: branch_id = $1 AND phone = $2) cannot use the
--    partial unique index (it requires allow_duplicate_phone = false), so it fell back to a trigram scan
--    (11.7 ms). A plain B-tree serves it in 0.23 ms.
--
-- Rollback (recreates the previous indexes):
--   CREATE INDEX ix_members_first_name_trgm ON forge.members USING gin (first_name extensions.gin_trgm_ops);
--   CREATE INDEX ix_members_last_name_trgm  ON forge.members USING gin (last_name extensions.gin_trgm_ops);
--   CREATE INDEX ix_members_email_trgm      ON forge.members USING gin (email extensions.gin_trgm_ops);
--   CREATE INDEX ix_members_phone_trgm      ON forge.members USING gin (phone extensions.gin_trgm_ops);
--   CREATE INDEX ix_members_code_trgm       ON forge.members USING gin (member_code extensions.gin_trgm_ops);
--   DROP INDEX forge."IX_members_branch_id_phone_lookup";
-- (The "IX_members_*" twins were exact duplicates and need not be recreated.)

DROP INDEX IF EXISTS forge.ix_members_first_name_trgm;
DROP INDEX IF EXISTS forge.ix_members_last_name_trgm;
DROP INDEX IF EXISTS forge.ix_members_email_trgm;
DROP INDEX IF EXISTS forge.ix_members_phone_trgm;
DROP INDEX IF EXISTS forge.ix_members_code_trgm;
DROP INDEX IF EXISTS forge."IX_members_first_name";
DROP INDEX IF EXISTS forge."IX_members_last_name";
DROP INDEX IF EXISTS forge."IX_members_email";
DROP INDEX IF EXISTS forge."IX_members_phone";
DROP INDEX IF EXISTS forge."IX_members_member_code";

CREATE INDEX IF NOT EXISTS "IX_members_branch_id_phone_lookup"
  ON forge.members (branch_id, phone)
  WHERE phone IS NOT NULL;
