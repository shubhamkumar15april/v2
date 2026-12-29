-- Limits an organization sets for what one person may do alone, and the requests that wait for a second person. A limit
-- counts what the same person did in every branch in the last 24 hours, in one currency. Also: the cash desk counts
-- cash by the moment it was saved.
SET search_path TO forge, extensions, public;

ALTER TABLE organizations
    -- A new Owner or Organization Head needs a second person.
    ADD COLUMN IF NOT EXISTS approve_new_owners boolean NOT NULL DEFAULT false;

-- One row for each kind and currency. A kind without rows has no limit. A kind with rows covers every currency: in one
-- without a row of its own, everything needs a second person.
CREATE TABLE IF NOT EXISTS organization_limits (
    organization_id text NOT NULL,
    kind character varying(16) NOT NULL,
    currency character varying(3) NOT NULL,
    above_minor bigint NOT NULL,
    CONSTRAINT "PK_organization_limits" PRIMARY KEY (organization_id, kind, currency),
    CONSTRAINT "FK_organization_limits_organizations" FOREIGN KEY (organization_id) REFERENCES organizations (id),
    CONSTRAINT "CK_organization_limits_kind" CHECK (kind IN ('refund', 'discount', 'void', 'expense')),
    CONSTRAINT "CK_organization_limits_above" CHECK (above_minor >= 0)
);

-- What somebody did alone while a limit was set.
CREATE TABLE IF NOT EXISTS limit_uses (
    id text NOT NULL,
    organization_id text NOT NULL,
    branch_id text NOT NULL,
    user_id text NOT NULL,
    kind character varying(16) NOT NULL,
    currency character varying(3) NOT NULL,
    amount_minor bigint NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_limit_uses" PRIMARY KEY (id),
    CONSTRAINT "FK_limit_uses_organizations" FOREIGN KEY (organization_id) REFERENCES organizations (id),
    CONSTRAINT "CK_limit_uses_amount" CHECK (amount_minor > 0)
);
-- The total of the last 24 hours, read before every limited action.
CREATE INDEX IF NOT EXISTS "IX_limit_uses_person"
    ON limit_uses (organization_id, user_id, kind, currency, created_at);

-- Everything that waits for a second person except refunds, which stay with their payment (payment_refund_requests).
CREATE TABLE IF NOT EXISTS approval_requests (
    id text NOT NULL,
    organization_id text NOT NULL,
    -- Null: it concerns the whole organization.
    branch_id text,
    kind character varying(16) NOT NULL,
    -- The invoice, the member or the account it is about. An expense and an invitation have none yet.
    subject_id text,
    amount_minor bigint,
    currency character varying(3),
    -- What it is, for the list: the plan, the invoice number or the category. Never somebody's name.
    about character varying(300) NOT NULL,
    reason character varying(500),
    -- What to do once approved. Emptied by the decision, so nothing in it is kept longer than needed.
    payload jsonb,
    status character varying(16) NOT NULL DEFAULT 'waiting',
    requested_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    decided_by text,
    decided_at timestamp with time zone,
    CONSTRAINT "PK_approval_requests" PRIMARY KEY (id),
    CONSTRAINT "FK_approval_requests_organizations" FOREIGN KEY (organization_id) REFERENCES organizations (id),
    CONSTRAINT "FK_approval_requests_branches" FOREIGN KEY (organization_id, branch_id)
        REFERENCES branches (organization_id, id) ON DELETE CASCADE,
    CONSTRAINT "CK_approval_requests_kind" CHECK (kind IN ('discount', 'void', 'expense', 'owner')),
    CONSTRAINT "CK_approval_requests_status" CHECK (status IN ('waiting', 'approved', 'declined')),
    CONSTRAINT "CK_approval_requests_decided" CHECK (
        (status = 'waiting') = (decided_at IS NULL) AND (status = 'waiting') = (decided_by IS NULL)
        AND (status = 'waiting' OR payload IS NULL)),
    -- Whoever approves is never the person who asked.
    CONSTRAINT "CK_approval_requests_approver" CHECK (status <> 'approved' OR decided_by <> requested_by)
);
-- One waiting request for the same thing.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_approval_requests_waiting"
    ON approval_requests (organization_id, kind, subject_id) WHERE status = 'waiting' AND subject_id IS NOT NULL;
-- The list of a branch, newest first.
CREATE INDEX IF NOT EXISTS "IX_approval_requests_list"
    ON approval_requests (organization_id, created_at DESC, id DESC);

REVOKE ALL ON organization_limits, limit_uses, approval_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON organization_limits TO forge_runtime;
GRANT SELECT, INSERT ON limit_uses TO forge_runtime;
GRANT SELECT, INSERT, UPDATE ON approval_requests TO forge_runtime;

DO $policies$
DECLARE
  name text;
  system constant text := $q$(SELECT current_setting('forge.purpose', true)) = 'system'$q$;
  in_organization constant text := $q$organization_id = (SELECT current_setting('forge.organization_id', true))$q$;
  in_branch constant text :=
    $q$branch_id = ANY ((SELECT string_to_array(current_setting('forge.branch_ids', true), ','))::text[])$q$;
BEGIN
  FOREACH name IN ARRAY ARRAY['organization_limits', 'limit_uses', 'approval_requests'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant ON forge.%I', name);
    EXECUTE format('CREATE POLICY tenant ON forge.%I TO forge_runtime USING (%s OR %s)', name, system,
      CASE name WHEN 'approval_requests' THEN format('(%s AND (branch_id IS NULL OR %s))', in_organization, in_branch)
        ELSE in_organization END);
    -- Like every other table once row-level security is on.
    IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'forge.organizations'::regclass) THEN
      EXECUTE format('ALTER TABLE forge.%I ENABLE ROW LEVEL SECURITY', name);
    END IF;
  END LOOP;
END
$policies$;

-- The one limit there was before.
INSERT INTO organization_limits (organization_id, kind, currency, above_minor)
SELECT DISTINCT o.id, 'refund', b.currency, o.refund_approval_above_minor
FROM organizations o JOIN branches b ON b.organization_id = o.id
WHERE o.refund_approval_above_minor IS NOT NULL
ON CONFLICT DO NOTHING;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS "CK_organizations_refund_approval";
ALTER TABLE organizations DROP COLUMN IF EXISTS refund_approval_above_minor;

-- The cash of one opening of the desk.
CREATE INDEX IF NOT EXISTS "IX_payments_cash_saved" ON payments (branch_id, created_at) WHERE method = 'cash';

RESET search_path;
COMMENT ON SCHEMA forge IS 'schema version 20261229110000';
