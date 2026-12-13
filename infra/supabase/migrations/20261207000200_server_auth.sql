DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'forge_runtime') THEN
    CREATE ROLE forge_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$role$;

ALTER TABLE forge.users
  DROP COLUMN password_hash,
  ALTER COLUMN mfa_enabled SET DEFAULT false,
  ADD COLUMN auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN auth_change_pending boolean NOT NULL DEFAULT false;

ALTER TABLE forge.sessions ADD COLUMN auth_session_id uuid NOT NULL;
ALTER TABLE forge.mfa_challenges ADD COLUMN auth_session_id uuid NOT NULL;

CREATE TABLE forge.auth_throttles (
  bucket text NOT NULL,
  minute timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts between 1 and 11),
  PRIMARY KEY (bucket, minute)
);

-- Reconcile an Auth user created before an interrupted Forge provisioning transaction.
-- This function exposes just the ID for the matching, trusted operation reference.
CREATE FUNCTION forge.provisioned_auth_user(target_email text, operation_key text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $lookup$
  SELECT id FROM auth.users
  WHERE lower(email) = lower(target_email)
    AND raw_app_meta_data->>'forge_operation' = operation_key
  LIMIT 1
$lookup$;

REVOKE ALL ON FUNCTION forge.provisioned_auth_user(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.provisioned_auth_user(text, text) TO forge_runtime;
GRANT USAGE ON SCHEMA forge TO forge_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA forge TO forge_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA forge FROM PUBLIC, anon, authenticated;

REVOKE UPDATE, DELETE, TRUNCATE ON
  forge.payments, forge.payment_allocations, forge.refunds, forge.attendance,
  forge.membership_events, forge.audit_events, forge.privacy_action_tombstones,
  forge.lead_activities, forge.expenses, forge.inventory_movements
FROM forge_runtime;

-- Bootstrap tokens are minted by the operator script. The app can only consume them.
REVOKE INSERT, DELETE ON forge.setup_tokens FROM forge_runtime;
