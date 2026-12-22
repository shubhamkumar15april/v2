/**
 * Server capacity notice from the `X-Forge-Capacity` response header (`warning; reason=database-size`,
 * `locked; reason=maintenance`). Locked means writes are paused and the app is read-only; data is never lost.
 */
export interface CapacityNotice {
  level: "warning" | "locked";
  reason: string;
}

export const CAPACITY_HEADER = "X-Forge-Capacity";

export function parseCapacityHeader(value: string | null): CapacityNotice | null {
  const match = /^(warning|locked); reason=([a-z-]{1,40})$/.exec(value?.trim() ?? "");
  return match ? { level: match[1] as CapacityNotice["level"], reason: match[2]! } : null;
}

export function sameCapacity(a: CapacityNotice | null, b: CapacityNotice | null): boolean {
  return a?.level === b?.level && a?.reason === b?.reason;
}

export function capacityMessage(notice: CapacityNotice): string {
  if (notice.level === "locked") {
    if (notice.reason === "maintenance")
      return "Read-only mode for maintenance. Your data is safe; changes are paused.";
    if (notice.reason === "database-read-only") {
      return "The database is locked read-only. Your data is safe; changes are paused until it is unlocked.";
    }
    return "Storage is nearly full, so Forge is read-only to protect your data. Ask the owner to free space or raise the limit.";
  }
  if (notice.reason === "connections") return "Forge is under heavy load. Things may be slower than usual.";
  return "Database storage is running low. Forge will switch to read-only mode before it fills up.";
}
