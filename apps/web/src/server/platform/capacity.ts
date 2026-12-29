import "server-only";
import type { Database } from "./postgres";

/**
 * Capacity thresholds (mirror of Forge.Infrastructure.Capacity). Above the warn line the API sends
 * `X-Forge-Capacity: warning; reason=…`; at the lock line, on `FORGE_WRITE_LOCK=true`, or when the database itself is
 * read-only (`forge-tools db lock`), writes get 503 `service-paused` while reads keep working.
 *
 * Env: `FORGE_DB_SIZE_LIMIT_MB` (0/unset = no size check), `FORGE_CAPACITY_WARN_PERCENT` (80),
 * `FORGE_CAPACITY_LOCK_PERCENT` (95), `FORGE_WRITE_LOCK`.
 */
export type CapacityLevel = "normal" | "warning" | "locked";

export interface CapacitySample {
  databaseBytes: number;
  connections: number;
  maxConnections: number;
  databaseReadOnly: boolean;
}

export interface CapacityOptions {
  databaseSizeLimitMb: number;
  warnPercent: number;
  lockPercent: number;
  writeLock: boolean;
}

export interface CapacityStatus {
  level: CapacityLevel;
  reason: string | null;
}

export const capacityHeader = "X-Forge-Capacity";
export const normalCapacity: CapacityStatus = { level: "normal", reason: null };
const releaseMargin = 2;
const sampleEveryMs = 60_000;

/** Writes that stay open while locked: they only touch sessions and are needed to reach the read-only app. */
const lockExemptRoutes = new Set([
  "/auth/login",
  "/auth/logout",
  "/auth/mfa/challenge",
  "/auth/otp/verify",
  "/auth/switch-branch",
  "/session",
]);

const sampleSql = `SELECT pg_database_size(current_database())::text AS bytes,
  (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
  current_setting('max_connections')::int AS max_connections,
  (current_setting('default_transaction_read_only') = 'on'
    OR EXISTS (SELECT 1 FROM pg_db_role_setting s
               WHERE s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
                 AND s.setrole IN (0, (SELECT oid FROM pg_roles WHERE rolname = current_user))
                 AND 'default_transaction_read_only=on' = ANY (s.setconfig))) AS read_only`;

function percent(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : fallback;
}

export function capacityOptions(env: NodeJS.ProcessEnv = process.env): CapacityOptions {
  const limit = Number(env.FORGE_DB_SIZE_LIMIT_MB ?? 0);
  const warnPercent = percent(env.FORGE_CAPACITY_WARN_PERCENT, 80);
  const lockPercent = percent(env.FORGE_CAPACITY_LOCK_PERCENT, 95);
  return {
    databaseSizeLimitMb: Number.isFinite(limit) && limit > 0 ? limit : 0,
    warnPercent: warnPercent < lockPercent ? warnPercent : 80,
    lockPercent: warnPercent < lockPercent ? lockPercent : 95,
    writeLock: env.FORGE_WRITE_LOCK === "true",
  };
}

export function evaluateCapacity(
  sample: CapacitySample | null,
  options: CapacityOptions,
  previous: CapacityStatus = normalCapacity,
): CapacityStatus {
  if (options.writeLock) return { level: "locked", reason: "maintenance" };
  if (sample?.databaseReadOnly) return { level: "locked", reason: "database-read-only" };
  const sizeRatio =
    sample && options.databaseSizeLimitMb > 0 ? sample.databaseBytes / (options.databaseSizeLimitMb * 1024 * 1024) : 0;
  const connectionRatio = sample && sample.maxConnections > 0 ? sample.connections / sample.maxConnections : 0;
  const wasSizeLocked = previous.level === "locked" && previous.reason === "database-size";
  const lockLine = (options.lockPercent - (wasSizeLocked ? releaseMargin : 0)) / 100;
  if (options.databaseSizeLimitMb > 0 && sizeRatio >= lockLine) return { level: "locked", reason: "database-size" };
  const warnLine = options.warnPercent / 100;
  if (options.databaseSizeLimitMb > 0 && sizeRatio >= warnLine) return { level: "warning", reason: "database-size" };
  return connectionRatio >= warnLine ? { level: "warning", reason: "connections" } : normalCapacity;
}

export function capacityHeaderValue(status: CapacityStatus): string | null {
  return status.level === "normal" ? null : `${status.level}; reason=${status.reason}`;
}

export function pausedDetail(status: CapacityStatus): string {
  if (status.reason === "maintenance") {
    return "Forge is in read-only mode for maintenance. Your data is safe; changes are paused until it ends.";
  }
  if (status.reason === "database-read-only") {
    return "The database is locked read-only. Your data is safe; changes are paused until an operator unlocks it.";
  }
  return "Database storage is nearly full, so Forge is in read-only mode to protect your data. Ask the owner to free space or raise the limit.";
}

export function writePaused(status: CapacityStatus, method: string, routePath: string): boolean {
  return status.level === "locked" && !["GET", "HEAD", "OPTIONS"].includes(method) && !lockExemptRoutes.has(routePath);
}

interface CapacityCache {
  sample: CapacitySample | null;
  status: CapacityStatus;
  sampledAt: number;
}

const CACHE_KEY = Symbol.for("forge.capacity");

function cache(): CapacityCache {
  const store = globalThis as Record<symbol, unknown>;
  store[CACHE_KEY] ??= { sample: null, status: normalCapacity, sampledAt: 0 } satisfies CapacityCache;
  return store[CACHE_KEY] as CapacityCache;
}

/**
 * The current status. The database is sampled at most once a minute per server instance, and only when a size limit
 * is set; without one, a database-level lock still surfaces as SQLSTATE 25006 → 503 `service-paused`.
 */
export async function currentCapacity(db: Database, now = Date.now()): Promise<CapacityStatus> {
  const state = cache();
  const options = capacityOptions();
  if (options.databaseSizeLimitMb > 0 && now - state.sampledAt >= sampleEveryMs) {
    state.sampledAt = now;
    try {
      const row = await db.one<{ bytes: string; connections: number; max_connections: number; read_only: boolean }>(
        sampleSql,
      );
      if (row) {
        state.sample = {
          databaseBytes: Number(row.bytes),
          connections: Number(row.connections),
          maxConnections: Number(row.max_connections),
          databaseReadOnly: row.read_only === true,
        };
      }
    } catch {
      // A failed sample keeps the previous one: an outage is not a capacity signal.
    }
  }
  state.status = evaluateCapacity(state.sample, options, state.status);
  return state.status;
}

/** Test hook: forget the cached sample. */
export function resetCapacityCache(): void {
  delete (globalThis as Record<symbol, unknown>)[CACHE_KEY];
}
