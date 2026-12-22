import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  capacityHeaderValue,
  capacityOptions,
  currentCapacity,
  evaluateCapacity,
  pausedDetail,
  resetCapacityCache,
  writePaused,
  type CapacityOptions,
  type CapacitySample,
} from "@/server/platform/capacity";
import type { Database } from "@/server/platform/postgres";

const MiB = 1024 * 1024;
const limit = (overrides: Partial<CapacityOptions> = {}): CapacityOptions => ({
  databaseSizeLimitMb: 100,
  warnPercent: 80,
  lockPercent: 95,
  writeLock: false,
  ...overrides,
});
const sample = (mb: number, connections = 10, databaseReadOnly = false): CapacitySample => ({
  databaseBytes: mb * MiB,
  connections,
  maxConnections: 100,
  databaseReadOnly,
});

// Same table as apps/api/tests/Unit/Forge.UnitTests/Infrastructure/CapacityTests.cs.
describe("capacity thresholds", () => {
  afterEach(() => {
    resetCapacityCache();
    vi.unstubAllEnvs();
  });

  it.each([
    [10, "normal", null],
    [79, "normal", null],
    [80, "warning", "database-size"],
    [94, "warning", "database-size"],
    [95, "locked", "database-size"],
    [120, "locked", "database-size"],
  ])("database at %i MiB of 100 is %s", (mb, level, reason) => {
    expect(evaluateCapacity(sample(mb), limit())).toEqual({ level, reason });
  });

  it("lifts a size lock only below the release margin", () => {
    const locked = evaluateCapacity(sample(96), limit());
    expect(evaluateCapacity(sample(93), limit(), locked).level).toBe("locked");
    expect(evaluateCapacity(sample(92), limit(), locked).level).toBe("warning");
  });

  it("lets manual and database locks win, and only warns on connections", () => {
    expect(evaluateCapacity(null, limit({ writeLock: true }))).toEqual({ level: "locked", reason: "maintenance" });
    expect(evaluateCapacity(sample(1, 10, true), limit({ databaseSizeLimitMb: 0 }))).toEqual({
      level: "locked",
      reason: "database-read-only",
    });
    expect(evaluateCapacity(sample(1, 85), limit())).toEqual({ level: "warning", reason: "connections" });
    expect(evaluateCapacity(sample(10_000), limit({ databaseSizeLimitMb: 0 })).level).toBe("normal");
  });

  it("pauses writes but keeps reads and sign-in open", () => {
    const locked = evaluateCapacity(null, limit({ writeLock: true }));
    expect(writePaused(locked, "POST", "/members")).toBe(true);
    expect(writePaused(locked, "DELETE", "/members/{id}")).toBe(true);
    expect(writePaused(locked, "GET", "/members")).toBe(false);
    expect(writePaused(locked, "POST", "/auth/login")).toBe(false);
    expect(writePaused(locked, "POST", "/auth/logout")).toBe(false);
    expect(writePaused({ level: "warning", reason: "database-size" }, "POST", "/members")).toBe(false);
    expect(capacityHeaderValue(locked)).toBe("locked; reason=maintenance");
    expect(pausedDetail(locked)).toContain("maintenance");
  });

  it("reads options from the environment with safe defaults", () => {
    vi.stubEnv("FORGE_DB_SIZE_LIMIT_MB", "500");
    vi.stubEnv("FORGE_CAPACITY_WARN_PERCENT", "99");
    vi.stubEnv("FORGE_CAPACITY_LOCK_PERCENT", "90");
    vi.stubEnv("FORGE_WRITE_LOCK", "true");
    expect(capacityOptions()).toEqual({ databaseSizeLimitMb: 500, warnPercent: 80, lockPercent: 95, writeLock: true });
  });

  it("samples the database at most once a minute, and only with a size limit", async () => {
    const one = vi
      .fn()
      .mockResolvedValue({ bytes: String(97 * MiB), connections: 3, max_connections: 100, read_only: false });
    const db = { one } as unknown as Database;

    expect(await currentCapacity(db, 1_000)).toEqual({ level: "normal", reason: null });
    expect(one).not.toHaveBeenCalled();

    vi.stubEnv("FORGE_DB_SIZE_LIMIT_MB", "100");
    expect(await currentCapacity(db, 100_000)).toEqual({ level: "locked", reason: "database-size" });
    expect(await currentCapacity(db, 130_000)).toEqual({ level: "locked", reason: "database-size" });
    expect(one).toHaveBeenCalledTimes(1);

    one.mockRejectedValueOnce(new Error("connection lost"));
    expect(await currentCapacity(db, 170_000)).toEqual({ level: "locked", reason: "database-size" });
    expect(one).toHaveBeenCalledTimes(2);
  });
});
