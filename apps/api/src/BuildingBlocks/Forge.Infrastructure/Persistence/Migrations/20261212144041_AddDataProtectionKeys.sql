-- ASP.NET Core Data Protection key ring, shared by every api and worker instance. Only the .NET backend uses it.
CREATE TABLE forge.data_protection_keys (
  id integer GENERATED ALWAYS AS IDENTITY,
  friendly_name character varying(256),
  xml text,
  CONSTRAINT "PK_data_protection_keys" PRIMARY KEY (id)
);
-- New tables are not covered by the baseline "GRANT ... ON ALL TABLES"; forge_jobs inherits forge_runtime.
GRANT SELECT, INSERT, UPDATE, DELETE ON forge.data_protection_keys TO forge_runtime;
REVOKE ALL ON forge.data_protection_keys FROM PUBLIC;
