-- Forge baseline compatibility preamble.
-- Lets the Supabase-authored migrations in supabase/migrations run unchanged on vanilla PostgreSQL 17.
-- Every statement is a no-op on Supabase, where these objects already exist.

DO $compat$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END
$compat$;

-- Minimal stand-in for Supabase Auth's user table. forge.users.auth_user_id references it and
-- forge.provisioned_auth_user() reads it. Password hashes are copied here only when users are
-- migrated off Supabase (see docs/migration/DatabaseMigrationPlan.md section 4).
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  encrypted_password text,
  raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
