import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Client, Pool, types, type PoolClient, type QueryResultRow } from "pg";
import { Problem } from "../domain/problem";
import { copyStream } from "./copy-stream";
import { rowSecurityOn, scopeSql, type DataScope } from "./data-scope";

export interface Database {
  rows<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T | undefined>;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  copy(sql: string): ReadableStream<Uint8Array>;
  /** Use `limitTo` of platform/data-scope.ts, which knows whether scopes are in use. */
  limitTo(scope: DataScope): Promise<void>;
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

/** Below pg's own limit, so that PostgreSQL stops a slow statement itself and the connection stays usable. */
const transactionTimeoutMs = () => queryTimeoutMs() - 500;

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
    // A scope travels with its statement in one trip. Statements are still sent one after another (see `query`).
    pipeline: rowSecurityOn(),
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
    // Every connection was busy for the whole wait: another wait would only make a full server's queue longer.
    if (!isConnectionError(err) || (err as Error).message === "timeout exceeded when trying to connect") throw err;
    await new Promise((r) => setTimeout(r, 250));
    return pool.connect();
  }
}

function isConnectionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  // An SQLSTATE is PostgreSQL's own answer to a statement, a lock timeout (55P03) included, so the connection is still
  // good. Only lost or refused connections (08xxx, 53300) and a server shutting down (57P0x) are not.
  if (typeof code === "string" && /^(?=.*\d)[0-9A-Z]{5}$/.test(code) && !/^(08|53300|57P)/.test(code)) {
    return false;
  }
  return error instanceof Error;
}

/**
 * One statement with its scope, in one trip: a scope lasts as long as its transaction, so the statement gets one. A
 * failed statement makes COMMIT a rollback, and COMMIT itself can fail (a constraint checked at the end).
 */
async function scoped<R extends QueryResultRow>(
  client: Client | PoolClient,
  scope: DataScope,
  sql: string,
  values?: unknown[],
) {
  const begin = `BEGIN; SET LOCAL statement_timeout = ${transactionTimeoutMs()}; ${scopeSql(scope)}`;
  const [started, answer, ended] = await Promise.allSettled([
    client.query(begin),
    client.query<R>(sql, values),
    client.query("COMMIT"),
  ]);
  if (started.status === "rejected") throw started.reason;
  if (answer.status === "rejected") throw answer.reason;
  if (ended.status === "rejected") throw ended.reason;
  return answer.value;
}

/** No connection could be had in the middle of a request. The caller answers it like a failure to connect at the start. */
export class DatabaseUnavailable extends Error {
  constructor(cause: unknown) {
    super("No database connection is available", { cause });
  }
}

/**
 * Runs a request's database work. A pooled connection is held for one statement, or for one transaction, and goes back
 * in between: a request that waits for a door device or a payment provider keeps none. On Cloudflare the request has its
 * own client, and Hyperdrive shares the real connections in the same way.
 */
export async function withDatabase<T>(run: (db: Database) => Promise<T>): Promise<T> {
  const cloudflare = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  const binding = cloudflare ? (getCloudflareContext().env as ForgeBindings).HYPERDRIVE : undefined;
  const connectionString = binding?.connectionString ?? process.env.FORGE_DATABASE_URL;
  if (!connectionString) throw new Error("Forge database connection is not configured");

  const connect = async (): Promise<Client | PoolClient> => {
    if (!cloudflare) return connectNodePoolWithRetry(connectionString);
    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 10000,
      query_timeout: queryTimeoutMs(),
      types: pgTypes,
      pipeline: rowSecurityOn(),
    });
    await client.connect();
    return client;
  };

  // The first statement uses this one, so an unreachable database is known before any work starts.
  let client: Client | PoolClient | null = await connect();
  let streaming = false;
  let destroyConnection = false;
  let txDepth = 0;
  let scope: DataScope | null = null;
  // One connection runs one statement at a time. pg deprecates calling client.query() while a query is still running
  // (Promise.all over db.rows, or a read started before the previous one settled), so every statement on this
  // connection waits for the previous one. Each statement is chained on its own, never a whole transaction, so the
  // statements inside transaction() still run.
  let lastStatement: Promise<unknown> = Promise.resolve();
  const query = <R extends QueryResultRow>(sql: string, values?: unknown[]) => {
    const run = lastStatement.then(async () => {
      if (!client) {
        client = await connect().catch((error: unknown) => {
          throw new DatabaseUnavailable(error);
        });
      }
      try {
        return await (scope && txDepth === 0 ? scoped<R>(client, scope, sql, values) : client.query<R>(sql, values));
      } catch (error) {
        if (isConnectionError(error)) destroyConnection = true;
        throw error;
      } finally {
        if (!cloudflare && txDepth === 0) releaseConnection();
      }
    });
    lastStatement = run.catch(() => undefined);
    return run;
  };

  const releaseConnection = () => {
    const target = client;
    client = null;
    if (!target) return;
    if ("release" in target) target.release(destroyConnection);
    else void target.end().catch(() => undefined);
    destroyConnection = false;
  };

  const db: Database = {
    async limitTo(next) {
      scope = next;
      if (txDepth > 0) await query(scopeSql(next));
    },
    async rows<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> {
      return (await query<T>(sql, values)).rows;
    },
    async one<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T | undefined> {
      return (await query<T>(sql, values)).rows[0];
    },
    async transaction(action) {
      const savepoint = txDepth > 0 ? `forge_sp_${txDepth}` : null;
      // From here to the end of the transaction, statements keep the connection.
      txDepth += 1;
      try {
        // The time limits end with the transaction (safe across PgBouncer and Hyperdrive) and travel with BEGIN, so
        // starting a save is one trip to the database.
        await query(
          savepoint
            ? `SAVEPOINT ${savepoint}`
            : `BEGIN; SET LOCAL statement_timeout = ${transactionTimeoutMs()}; SET LOCAL lock_timeout = 5000${scope ? `; ${scopeSql(scope)}` : ""}`,
        );
        const result = await action();
        await query(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT");
        return result;
      } catch (error) {
        // A connection that is about to be closed rolls back by itself; ROLLBACK would first wait for the lost statement.
        if (client && !destroyConnection) {
          // Going back to a savepoint also takes back a scope named after it.
          const again = scope ? `; ${scopeSql(scope)}` : "";
          await query(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}${again}` : "ROLLBACK").catch(() => {
            destroyConnection = true;
          });
        }
        throw error;
      } finally {
        txDepth -= 1;
        // A statement nobody waited for may still be queued on this connection.
        if (!cloudflare && txDepth === 0) {
          await lastStatement;
          if (txDepth === 0) releaseConnection();
        }
      }
    },
    copy(sql) {
      if (streaming) throw new Error("Only one export stream can use a database connection.");
      // The export runs on its own connection, so a held one goes back at once.
      if (cloudflare) {
        // No count here: an isolate serves few requests and may drop one without telling the stream.
        releaseConnection();
        streaming = true;
        return copyStream(connectionString, sql, undefined, scope);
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
      return copyStream(connectionString, sql, () => adjustActiveCopyCount(-1), scope);
    },
  };

  try {
    // Nothing is visible until the caller says whose data it works on.
    return await run(db);
  } finally {
    releaseConnection();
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
