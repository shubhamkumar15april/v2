-- Until when a temporary password works. The API sets it when an account is created or its password is reset, and reads
-- it only while must_change_password is true, so a password somebody chose never expires.
-- Temporary passwords that are waiting today get the same 72 hours, counted from this update; without that the oldest
-- ones would stay valid for ever. No functions, no table rewrite; forge_runtime already has table-level grants.
ALTER TABLE forge.users ADD COLUMN IF NOT EXISTS temporary_password_expires_at timestamptz;

UPDATE forge.users SET temporary_password_expires_at = now() + interval '72 hours'
WHERE must_change_password AND temporary_password_expires_at IS NULL;
