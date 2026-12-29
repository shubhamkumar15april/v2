import type { Database } from "./postgres";

/**
 * The newest file in infra/supabase/migrations when this code was built. Each new migration ends with
 * `COMMENT ON SCHEMA forge IS 'schema version <its timestamp>'`; tests/database/schema-version.test.ts compares the three.
 */
export const EXPECTED_SCHEMA_VERSION = "20261229110000";

/**
 * Whether the database has every update this code knows. The app also runs on a database that is behind (it leaves out
 * what is not there yet), so this is a warning for whoever releases, not a failure. Also proves the connection.
 */
export async function schemaState(db: Pick<Database, "one">): Promise<"current" | "behind"> {
  const row = await db.one<{ version: string | null }>(
    `SELECT substring(obj_description(to_regnamespace('forge')::oid,'pg_namespace') FROM '^schema version (\\d{14})$') AS version`,
  );
  return row?.version && row.version >= EXPECTED_SCHEMA_VERSION ? "current" : "behind";
}
