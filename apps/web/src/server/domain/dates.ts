export function gymDay(zone: string, time = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(time);
  const get = (name: string) => parts.find((part) => part.type === name)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function zoneWallParts(zone: string, utcMs: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const hour = map.hour === "24" ? "00" : map.hour;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(hour),
    minute: Number(map.minute),
    second: Number(map.second),
    formatted: `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`,
  };
}

/**
 * Formats an instant as `"YYYY-MM-DD HH:mm:ss"` in the branch's IANA time zone (for TimeWatch iDMS AddUser).
 */
export function formatBranchLocalDateTime(zone: string, date: Date): string {
  return zoneWallParts(zone, date.getTime()).formatted;
}

/**
 * Converts a local branch wall-clock date (`YYYY-MM-DD`) and time (`HH:mm:ss`) to an exact UTC Date.
 */
export function branchLocalToUtc(zone: string, dateStr: string, timeStr = "00:00:00"): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh = 0, mm = 0, ss = 0] = timeStr.split(":").map(Number);
  const targetUtcAsIfWall = Date.UTC(y!, m! - 1, d!, hh, mm, ss);
  let guessMs = targetUtcAsIfWall;
  for (let i = 0; i < 3; i += 1) {
    const shown = zoneWallParts(zone, guessMs);
    const shownAsUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
    const diff = targetUtcAsIfWall - shownAsUtc;
    if (diff === 0) break;
    guessMs += diff;
  }
  return new Date(guessMs);
}

/**
 * Parses TimeWatch iDMS PunchTime (`"YYYY-MM-DDTHH:mm:ss"` or `"YYYY-MM-DD HH:mm:ss"` in device local time)
 * to UTC using the branch's IANA time zone. Respects explicit offsets if present.
 */
export function parseDeviceLocalPunchAt(zone: string, rawPunchTime: string): Date | null {
  const trimmed = rawPunchTime.trim();
  if (!trimmed) return null;
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const explicit = new Date(trimmed);
    return Number.isNaN(explicit.getTime()) ? null : explicit;
  }
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/.exec(trimmed);
  if (!match) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  const timeWithSeconds = match[2]!.length === 5 ? `${match[2]}:00` : match[2]!;
  return branchLocalToUtc(zone, match[1]!, timeWithSeconds);
}
