-- When a person proved, with a code sent there, that they read the email address of their account.
-- Undo: ALTER TABLE forge.users DROP COLUMN email_verified_at;
ALTER TABLE forge.users ADD COLUMN IF NOT EXISTS email_verified_at timestamp with time zone;

COMMENT ON SCHEMA forge IS 'schema version 20261229092000';
