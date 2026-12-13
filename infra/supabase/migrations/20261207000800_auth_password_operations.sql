ALTER TABLE forge.users
  ADD COLUMN auth_password_version text,
  ADD COLUMN auth_self_change text;
