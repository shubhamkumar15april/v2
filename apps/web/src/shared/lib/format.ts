import { currencyDigits } from "@/shared/lib/money";

/** Formats integer minor units in the currency's own exponent (INR/USD 2, JPY 0, KWD 3). */
export function formatMoneyMinor(amountMinor: number, currency = "INR"): string {
  const digits = currencyDigits(currency);
  const major = amountMinor / 10 ** digits;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(digits)}`;
  }
}

export function addDaysIso(isoDate: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "—";
  const parts = isoDate.split("-").map(Number);
  const year = parts[0]!;
  const month = parts[1]! - 1;
  const day = parts[2]!;
  const dt = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(dt.getTime())) return "—";
  dt.setUTCDate(dt.getUTCDate() + days);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toISOString().slice(0, 10);
}

/** The calendar day of a moment in a time zone, YYYY-MM-DD; now when it is left out. */
export const gymDayIn = (timeZone: string | undefined, moment: string | Date = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(new Date(moment));

export function diffDaysIso(laterIso: string, earlierIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(laterIso) || !/^\d{4}-\d{2}-\d{2}$/.test(earlierIso)) return 0;
  const [y1 = 2026, m1 = 1, d1 = 1] = laterIso.split("-").map(Number);
  const [y2 = 2026, m2 = 1, d2 = 1] = earlierIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}

// ── Dates, times and labels ─────────────────────────────────────────────────
// One display format everywhere: "8 Dec 2026", "07:00", "8 Dec 2026, 07:00". Calendar days (YYYY-MM-DD) are shown
// as-is; instants are shown in the branch time zone, never in UTC.

const LOCALE = "en-IN";
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY = "—";

function toDate(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(DAY_PATTERN.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "8 Dec 2026". A calendar day is never shifted by time zone; an instant is shown on its day in `timeZone`. */
export function formatDate(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return EMPTY;
  const date = toDate(value);
  if (!date) return EMPTY;
  const zone = typeof value === "string" && DAY_PATTERN.test(value) ? "UTC" : timeZone;
  return new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: zone }).format(
    date,
  );
}

/** "07:00" (24-hour) in `timeZone`. */
export function formatTime(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return EMPTY;
  const date = toDate(value);
  if (!date) return EMPTY;
  return new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(
    date,
  );
}

/** "8 Dec 2026, 07:00" in `timeZone`. */
export function formatDateTime(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return EMPTY;
  return `${formatDate(value, timeZone)}, ${formatTime(value, timeZone)}`;
}

/** When something happened, for a list that is mostly today's: "07:42" on `today`, "27 Dec 2026, 07:42" on another day. */
export function formatWhen(value: string, day: string, today: string, timeZone?: string): string {
  return day === today ? formatTime(value, timeZone) : formatDateTime(value, timeZone);
}

/** "partially_paid" → "Partially paid". Status codes stay lowercase in data; only the label changes. */
export function formatStatus(status: string | null | undefined): string {
  if (!status) return EMPTY;
  const words = status.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
