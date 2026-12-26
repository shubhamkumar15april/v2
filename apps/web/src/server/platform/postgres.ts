import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Client, Pool, types, type PoolClient, type QueryResultRow } from "pg";
import { Problem } from "../api/problem";
import { copyStream } from "./copy-stream";

export interface Database {
  rows<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T | undefined>;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  copy(sql: string): ReadableStream<Uint8Array>;
}

interface ForgeBindings {
  HYPERDRIVE?: { connectionString: string };
}

interface PoolCacheEntry {
  connectionString: string;
  pool: Pool;
}

const pgTypes = {
  // Preserve date-only gym days and exact PostgreSQL numeric values.
  getTypeParser: (oid: number) => (oid === 1082 || oid === 20 || oid === 1700 ? String : types.getTypeParser(oid)),
};

const POOL_GLOBAL_KEY = Symbol.for("forge.pg.pool");
const COPY_ACTIVE_KEY = Symbol.for("forge.pg.copy_active");

function getActiveCopyCount(): number {
  return (globalThis as Record<symbol, number | undefined>)[COPY_ACTIVE_KEY] ?? 0;
}

function adjustActiveCopyCount(delta: number): void {
  const store = globalThis as Record<symbol, number | undefined>;
  store[COPY_ACTIVE_KEY] = Math.max(0, (store[COPY_ACTIVE_KEY] ?? 0) + delta);
}

function boundedIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isSafeInteger(raw) || raw < min || raw > max) return fallback;
  return raw;
}

function queryTimeoutMs(): number {
  return boundedIntEnv("FORGE_DB_QUERY_TIMEOUT_MS", 15000, 1000, 120000);
}

function defaultPoolMax(connectionString: string): number {
  try {
    const port = new URL(connectionString).port;
    // Supabase Session Pooler (:5432) has tight upstream client slots; reserve headroom across workers/reloads.
    if (port === "5432") return 6;
  } catch {
    // Fallback if non-standard URI
  }
  return 15;
}

function getNodePool(connectionString: string): Pool {
  const store = globalThis as Record<symbol, PoolCacheEntry | undefined>;
  const existing = store[POOL_GLOBAL_KEY];
  if (existing && existing.connectionString === connectionString) {
    return existing.pool;
  }
  if (existing) {
    void existing.pool.end().catch(() => undefined);
  }
  const pool = new Pool({
    connectionString,
    max: boundedIntEnv("FORGE_DB_POOL_MAX", defaultPoolMax(connectionString), 2, 100),
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    query_timeout: queryTimeoutMs(),
    allowExitOnIdle: true,
    types: pgTypes,
  });
  pool.on("error", () => undefined);
  store[POOL_GLOBAL_KEY] = { connectionString, pool };
  return pool;
}

async function connectNodePoolWithRetry(connectionString: string): Promise<PoolClient> {
  const pool = getNodePool(connectionString);
  try {
    return await pool.connect();
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    await new Promise((r) => setTimeout(r, 250));
    return pool.connect();
  }
}

function isConnectionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  // Preserve pooled socket unless TCP/connection/admin-shutdown error occurred (skip SQLSTATE 22xxx/23xxx/40xxx/42xxx).
  if (typeof code === "string" && /^(22|23|40|42|P0)/.test(code)) {
    return false;
  }
  return error instanceof Error;
}

export async function withDatabase<T>(run: (db: Database) => Promise<T>): Promise<T> {
  const cloudflare = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  const binding = cloudflare ? (getCloudflareContext().env as ForgeBindings).HYPERDRIVE : undefined;
  const connectionString = binding?.connectionString ?? process.env.FORGE_DATABASE_URL;
  if (!connectionString) throw new Error("Forge database connection is not configured");

  let standaloneClient: Client | null = null;
  let poolClient: PoolClient | null = null;

  if (cloudflare) {
    standaloneClient = new Client({
      connectionString,
      connectionTimeoutMillis: 10000,
      query_timeout: queryTimeoutMs(),
      types: pgTypes,
    });
    await standaloneClient.connect();
  } else {
    poolClient = await connectNodePoolWithRetry(connectionString);
  }

  const activeClient = (poolClient ?? standaloneClient)!;
  let streaming = false;
  let destroyConnection = false;
  let txDepth = 0;
  // One connection runs one statement at a time. pg deprecates calling client.query() while a query is still running
  // (Promise.all over db.rows, or a read started before the previous one settled), so every statement on this
  // connection waits for the previous one. Each statement is chained on its own, never a whole transaction, so the
  // statements inside transaction() still run.
  let lastStatement: Promise<unknown> = Promise.resolve();
  const query = <R extends QueryResultRow>(sql: string, values?: unknown[]) => {
    const run = lastStatement.then(() => activeClient.query<R>(sql, values));
    lastStatement = run.catch(() => undefined);
    return run;
  };

  const releaseConnection = () => {
    if (poolClient) {
      poolClient.release(destroyConnection);
      poolClient = null;
      return;
    }
    if (standaloneClient) {
      const target = standaloneClient;
      standaloneClient = null;
      void target.end().catch(() => undefined);
    }
  };

  const db: Database = {
    async rows<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> {
      try {
        return (await query<T>(sql, values)).rows;
      } catch (error) {
        if (isConnectionError(error)) destroyConnection = true;
        throw error;
      }
    },
    async one<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T | undefined> {
      try {
        const result = await query<T>(sql, values);
        return result.rows[0];
      } catch (error) {
        if (isConnectionError(error)) destroyConnection = true;
        throw error;
      }
    },
    async transaction(action) {
      const savepoint = txDepth > 0 ? `forge_sp_${txDepth}` : null;
      try {
        await query(savepoint ? `SAVEPOINT ${savepoint}` : "BEGIN");
        if (!savepoint) {
          // Enforce transaction-local statement and lock timeouts (safe across PgBouncer / Hyperdrive).
          await query("SET LOCAL statement_timeout = 30000");
          await query("SET LOCAL lock_timeout = 5000");
        }
        txDepth += 1;
      } catch (error) {
        if (isConnectionError(error)) destroyConnection = true;
        throw error;
      }
      try {
        const result = await action();
        if (savepoint) {
          await query(`RELEASE SAVEPOINT ${savepoint}`);
        } else {
          await query("COMMIT");
        }
        return result;
      } catch (error) {
        if (isConnectionError(error)) destroyConnection = true;
        await query(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}` : "ROLLBACK").catch(() => {
          destroyConnection = true;
        });
        throw error;
      } finally {
        txDepth = Math.max(0, txDepth - 1);
      }
    },
    copy(sql) {
      if (streaming) throw new Error("Only one export stream can use a database connection.");
      // The export runs on its own connection, so this one goes back to the pool at once.
      if (cloudflare) {
        // No count here: an isolate serves few requests and may drop one without telling the stream.
        releaseConnection();
        streaming = true;
        return copyStream(connectionString, sql);
      }
      const maxConcurrentCopy = boundedIntEnv("FORGE_MAX_CONCURRENT_COPY", 3, 1, 20);
      if (getActiveCopyCount() >= maxConcurrentCopy) {
        throw new Problem(
          429,
          "rate-limit-exceeded",
          "Too many concurrent CSV exports in progress. Try again shortly.",
        );
      }
      releaseConnection();
      streaming = true;
      adjustActiveCopyCount(1);
      return copyStream(connectionString, sql, () => adjustActiveCopyCount(-1));
    },
  };

  try {
    return await run(db);
  } finally {
    if (!streaming) releaseConnection();
  }
}

export function sqlName(identifier: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error("Invalid internal SQL identifier");
  return `"${identifier}"`;
}

export async function insert(db: Database, table: string, values: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(values).map(sqlName);
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  await db.rows(
    `INSERT INTO forge.${sqlName(table)} (${columns.join(",")}) VALUES (${placeholders.join(",")})`,
    Object.values(values),
  );
}
