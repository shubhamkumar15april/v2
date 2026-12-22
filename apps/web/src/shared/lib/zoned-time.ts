/**
 * Wall-clock helpers for forms. A date and time typed at the desk mean the branch's local time, so they are
 * converted with the branch's IANA zone (the browser's zone when `timeZone` is undefined), never read as UTC.
 */

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallParts(atMs: number, timeZone?: string): WallParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(atMs));
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** The calendar day (`YYYY-MM-DD`) that `at` falls on in `timeZone`. */
export function dayInZone(at: Date, timeZone?: string): string {
  const { year, month, day } = wallParts(at.getTime(), timeZone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The instant (ISO 8601, UTC) of wall-clock `date` (`YYYY-MM-DD`) and `time` (`HH:mm`) in `timeZone`. */
export function zonedWallTimeToIso(date: string, time: string, timeZone?: string): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const shown = wallParts(guess, timeZone);
    const diff = target - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}

/** `YYYY-MM-DD HH:mm:ss` of `iso` in `timeZone`: a sortable, second-precise stamp for logs such as the audit trail. */
export function zonedTimestamp(iso: string, timeZone?: string): string {
  const atMs = Date.parse(iso);
  if (Number.isNaN(atMs)) return iso;
  const p = wallParts(atMs, timeZone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${dayInZone(new Date(atMs), timeZone)} ${two(p.hour)}:${two(p.minute)}:${two(p.second)}`;
}

/** The instant (ISO 8601, UTC) of a `datetime-local` value (`YYYY-MM-DDTHH:mm`) read as wall time in `timeZone`. */
export function wallInputToIso(value: string, timeZone?: string): string {
  const [date = "", time = "00:00"] = value.split("T");
  return zonedWallTimeToIso(date, time.slice(0, 5), timeZone);
}
