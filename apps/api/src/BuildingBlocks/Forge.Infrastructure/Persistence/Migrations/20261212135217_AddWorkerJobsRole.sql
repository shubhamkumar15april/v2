-- The forge_jobs login used by Forge.Worker. It inherits forge_runtime table privileges and owns the hangfire schema, so
-- Hangfire can install and upgrade its tables. The operator sets the password (forge-tools db roles).
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'forge_jobs') THEN
    CREATE ROLE forge_jobs LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$role$;

GRANT forge_runtime TO forge_jobs;
GRANT USAGE ON SCHEMA forge TO forge_jobs;
-- run_maintenance() is SECURITY INVOKER: grant the routines it calls that forge_runtime does not have.
-- (reconcile_ledgers, reconcile_member, cancel_membership, append_membership_event are inherited.)
GRANT EXECUTE ON FUNCTION forge.run_maintenance(), forge.run_membership_lifecycle() TO forge_jobs;

CREATE SCHEMA IF NOT EXISTS hangfire AUTHORIZATION forge_jobs;
REVOKE ALL ON SCHEMA hangfire FROM PUBLIC;
