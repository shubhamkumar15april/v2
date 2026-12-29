// A throwaway PostgreSQL database holding the real schema: the same preamble the .NET baseline uses, then the files in
// infra/supabase/migrations. The BFF connects to it with the rights of forge_runtime, as in production, so a statement
// that is invalid or lacks a grant fails here and nowhere earlier.
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client, type QueryResultRow } from "pg";

const repository = path.resolve(import.meta.dirname, "../../../../..");
const migrations = path.join(repository, "infra/supabase/migrations");
const preamble = path.join(
  repository,
  "apps/api/src/BuildingBlocks/Forge.Infrastructure/Persistence/Baseline/000_vanilla_postgres_compat.sql",
);

/** Only schedules maintenance with pg_cron, which plain PostgreSQL does not have. The .NET baseline leaves it out too. */
const schedule = "20261207000700_schedule_jobs.sql";

const variable = "FORGE_TEST_DATABASE_URL";
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether these tests can run. Without the variable they are skipped on a developer's machine; in CI that is an error,
 * so the job cannot pass by testing nothing.
 */
export function hasTestServer(): boolean {
  if (process.env[variable]) return true;
  if (process.env.CI) throw new Error(`${variable} is required in CI.`);
  return false;
}

/** The admin address of the PostgreSQL server. Only this machine: these tests create and drop databases. */
function serverUrl(): URL {
  const url = new URL(process.env[variable] ?? "");
  if (!localHosts.has(url.hostname)) throw new Error(`${variable} must point at this machine.`);
  return url;
}

export interface TestDatabase {
  /** Runs a statement as the administrator, for seeding and for looking at what was stored. */
  admin<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]>;
  drop(): Promise<void>;
}

/** Creates the database and points the BFF at it. `upTo` leaves out every migration after that file. */
export async function createTestDatabase(options: { upTo?: string } = {}): Promise<TestDatabase> {
  const files = readdirSync(migrations)
    .filter((file) => file.endsWith(".sql") && file !== schedule)
    .sort();
  if (options.upTo && !files.includes(options.upTo)) throw new Error(`No migration ${options.upTo}.`);
  const applied = files.filter((file) => !options.upTo || file <= options.upTo);

  const name = `forge_test_${randomBytes(6).toString("hex")}`;
  const server = serverUrl();
  const onServer = async (sql: string) => {
    const client = new Client({ connectionString: server.href });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  await onServer(`CREATE DATABASE ${name}`);

  const database = new URL(server.href);
  database.pathname = `/${name}`;
  const admin = new Client({ connectionString: database.href });
  await admin.connect();
  const drop = async () => {
    await admin.end();
    await closeBffPool();
    await onServer(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  };
  try {
    for (const file of [preamble, ...applied.map((file) => path.join(migrations, file))]) {
      await admin.query(readFileSync(file, "utf8")).catch((error: Error) => {
        throw new Error(`${path.basename(file)}: ${error.message}`, { cause: error });
      });
      // A migration may leave its own search_path behind; the next one starts clean, as it does with `supabase db push`.
      await admin.query("RESET ALL");
    }
    if (process.env.FORGE_ROW_SECURITY === "on" && !options.upTo)
      await admin.query(readFileSync(path.join(migrations, "../pending/enable_row_level_security.sql"), "utf8"));
  } catch (error) {
    await drop();
    throw error;
  }

  // The role is taken on the connection. Giving forge_runtime a password would change it for the whole server.
  const runtime = new URL(database.href);
  runtime.searchParams.set("options", "-c role=forge_runtime");
  process.env.FORGE_DATABASE_URL = runtime.href;

  return {
    admin: async <T extends QueryResultRow>(sql: string, values?: unknown[]) =>
      (await admin.query<T>(sql, values)).rows,
    drop,
  };
}

/** The BFF keeps its pool on globalThis (platform/postgres.ts); the database cannot be dropped while it is open. */
async function closeBffPool(): Promise<void> {
  const key = Symbol.for("forge.pg.pool");
  const store = globalThis as Record<symbol, { pool: { end(): Promise<void> } } | undefined>;
  await store[key]?.pool.end();
  store[key] = undefined;
}
