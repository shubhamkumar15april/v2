-- Safety rules of an organization, chosen by its Head and off until then: two-step sign-in for the people who run it,
-- and a second person for larger refunds. Also: access that ends by itself, access reviews, and messages to the person
-- whose account changed.
SET search_path TO forge, extensions, public;

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS require_two_step boolean NOT NULL DEFAULT false,
    -- In the smallest unit of each branch's own currency. Null: no refund needs a second person. Zero: every one does.
    ADD COLUMN IF NOT EXISTS refund_approval_above_minor bigint;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS "CK_organizations_refund_approval";
ALTER TABLE organizations ADD CONSTRAINT "CK_organizations_refund_approval"
    CHECK (refund_approval_above_minor IS NULL OR refund_approval_above_minor >= 0);

ALTER TABLE role_assignments
    ADD COLUMN IF NOT EXISTS expires_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS reviewed_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS reviewed_by text;
-- The organization always keeps its Head, so that role never ends by itself.
ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS "CK_role_assignments_expiry";
ALTER TABLE role_assignments ADD CONSTRAINT "CK_role_assignments_expiry"
    CHECK (expires_at IS NULL OR role_key <> 'org_head');
-- The scheduled work ends what has run out.
CREATE INDEX IF NOT EXISTS "IX_role_assignments_expiry"
    ON role_assignments (expires_at) WHERE revoked_at IS NULL AND expires_at IS NOT NULL;

-- A refund that waits for a second person, or was turned down by one.
ALTER TABLE payment_refund_requests
    ADD COLUMN IF NOT EXISTS through_provider boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS decided_by text,
    ADD COLUMN IF NOT EXISTS decided_at timestamp with time zone;
ALTER TABLE payment_refund_requests DROP CONSTRAINT IF EXISTS "CK_payment_refund_requests_status";
ALTER TABLE payment_refund_requests ALTER COLUMN status TYPE character varying(24);
ALTER TABLE payment_refund_requests ADD CONSTRAINT "CK_payment_refund_requests_status"
    CHECK (status IN ('pending', 'processed', 'failed', 'review', 'awaiting_approval', 'declined'));
-- Whoever approves a refund is never the person who asked for it.
ALTER TABLE payment_refund_requests DROP CONSTRAINT IF EXISTS "CK_payment_refund_requests_approver";
ALTER TABLE payment_refund_requests ADD CONSTRAINT "CK_payment_refund_requests_approver"
    CHECK (decided_by IS NULL OR status = 'declined' OR decided_by <> created_by);
-- The alerts list a branch's waiting ones, oldest first.
CREATE INDEX IF NOT EXISTS "IX_payment_refund_requests_awaiting"
    ON payment_refund_requests (branch_id, created_at) WHERE status = 'awaiting_approval';

-- A message is for a member or for the holder of an account.
ALTER TABLE reminder_jobs ALTER COLUMN member_id DROP NOT NULL;
ALTER TABLE reminder_jobs ADD COLUMN IF NOT EXISTS user_id text;
ALTER TABLE reminder_jobs DROP CONSTRAINT IF EXISTS "FK_reminder_jobs_users_user_id";
ALTER TABLE reminder_jobs ADD CONSTRAINT "FK_reminder_jobs_users_user_id"
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE reminder_jobs DROP CONSTRAINT IF EXISTS "CK_reminder_jobs_recipient";
ALTER TABLE reminder_jobs ADD CONSTRAINT "CK_reminder_jobs_recipient" CHECK (num_nonnulls(member_id, user_id) = 1);
-- A password can be recovered and an account locked before anybody is signed in.
DROP POLICY IF EXISTS sign_in ON reminder_jobs;
CREATE POLICY sign_in ON reminder_jobs FOR INSERT TO forge_runtime
    WITH CHECK (user_id IS NOT NULL AND (SELECT current_setting('forge.purpose', true)) = 'sign-in');

-- What happened to one account, newest first: My Account shows it, and a code is refused when it was used before.
CREATE INDEX IF NOT EXISTS "IX_audit_events_user"
    ON audit_events (entity_id, occurred_at DESC) WHERE entity_type = 'user';

RESET search_path;
COMMENT ON SCHEMA forge IS 'schema version 20261229100000';
