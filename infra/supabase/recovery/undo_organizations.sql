-- Takes the six organization migrations back out: 20261229090000_organizations, 20261229091000_organization_backfill,
-- 20261229092000_email_verified, 20261229093000_row_level_security_policies, 20261229100000_access_safety and
-- 20261229110000_approvals. Only for going back to a version of the app from before organizations, after a backup: it
-- deletes every role assignment, changed permission, invitation, limit and approval, and unsent messages to account
-- holders. Whatever still waited for a second person counts as not done.
-- Accounts, their one role and their branches (users, user_branches) stay, and they are what that older app reads.
--   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f infra/supabase/recovery/undo_organizations.sql
-- Then remove the six versions from supabase_migrations.schema_migrations, or they will not be applied again.
SET search_path TO forge, extensions, public;

DO $row_security$
DECLARE
  found record;
BEGIN
  FOR found IN SELECT c.relname AS name FROM pg_class c
    WHERE c.relnamespace = 'forge'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE forge.%I DISABLE ROW LEVEL SECURITY', found.name);
  END LOOP;
  FOR found IN SELECT policyname AS policy, tablename AS name FROM pg_policies WHERE schemaname = 'forge' LOOP
    EXECUTE format('DROP POLICY %I ON forge.%I', found.policy, found.name);
  END LOOP;
END
$row_security$;

DROP INDEX IF EXISTS "IX_audit_events_user", "IX_payment_refund_requests_awaiting", "IX_payments_cash_saved";
DROP TABLE IF EXISTS approval_requests, limit_uses, organization_limits;
DELETE FROM reminder_jobs WHERE member_id IS NULL;
ALTER TABLE reminder_jobs DROP COLUMN IF EXISTS user_id;
ALTER TABLE reminder_jobs ALTER COLUMN member_id SET NOT NULL;
ALTER TABLE payment_refund_requests DROP CONSTRAINT IF EXISTS "CK_payment_refund_requests_status";
UPDATE payment_refund_requests SET status = 'failed', last_error = 'This refund was not approved.'
    WHERE status IN ('awaiting_approval', 'declined');
ALTER TABLE payment_refund_requests DROP COLUMN IF EXISTS through_provider, DROP COLUMN IF EXISTS decided_by,
    DROP COLUMN IF EXISTS decided_at;
ALTER TABLE payment_refund_requests ALTER COLUMN status TYPE character varying(16);
ALTER TABLE payment_refund_requests ADD CONSTRAINT "CK_payment_refund_requests_status"
    CHECK (status IN ('pending', 'processed', 'failed', 'review'));

DROP TABLE IF EXISTS invitations, assignment_permissions, role_assignments, role_permissions, permissions, roles,
    organization_memberships;
ALTER TABLE branches DROP COLUMN IF EXISTS organization_id;
DROP TABLE IF EXISTS organizations;
ALTER TABLE users DROP COLUMN IF EXISTS email_verified_at;

RESET search_path;
COMMENT ON SCHEMA forge IS 'schema version 20261228110000';
