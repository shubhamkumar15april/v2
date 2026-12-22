-- ADR 0004: drop every database function in schema forge. Their logic now lives in C#:
--   member_access_status, append_membership_event, cancel_membership, reconcile_member,
--   run_membership_lifecycle                         → Forge.Modules.Memberships
--   reconcile_ledgers (+ run_maintenance's loop)     → Forge.Modules.Billing
--   retention_candidates                             → Forge.Modules.Privacy
--   import_country_code, create_import_preview,
--   apply_import_preview                             → Forge.Modules.CsvImport
--   run_maintenance (clean-up tail)                  → Forge.Infrastructure/Jobs/ExpiryCleanupTask
--   provisioned_auth_user                            → removed with Supabase Auth (Identity cutover)
-- HELD BACK: see README.md in this folder for when this may move into ../migrations. No CASCADE, so anything that
-- still depends on a function makes this fail instead of silently dropping it.
DROP FUNCTION forge.run_maintenance();
DROP FUNCTION forge.run_membership_lifecycle();
DROP FUNCTION forge.reconcile_member(text, text, date, text);
DROP FUNCTION forge.cancel_membership(text, text, date, timestamptz, text);
DROP FUNCTION forge.append_membership_event(text, text, text, date, text, jsonb);
DROP FUNCTION forge.member_access_status(text, text, date);
DROP FUNCTION forge.reconcile_ledgers(text);
DROP FUNCTION forge.retention_candidates(text, date);
DROP FUNCTION forge.apply_import_preview(text, text, int);
DROP FUNCTION forge.create_import_preview(text, text, text, jsonb);
DROP FUNCTION forge.import_country_code(text, text);
DROP FUNCTION forge.provisioned_auth_user(text, text);
