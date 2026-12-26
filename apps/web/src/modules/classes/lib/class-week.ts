/** Monday of the week `today` (`YYYY-MM-DD`) falls in, moved by `offset` weeks. */
export function weekStart(today: string, offset = 0): string {
  const day = new Date(`${today}T00:00:00Z`);
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - sinceMonday + offset * 7);
  return day.toISOString().slice(0, 10);
}

/** The seven days from `monday`, as `YYYY-MM-DD`. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(`${monday}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
}

/** `day` moved by `count` days. */
export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** The first of the month `day` falls in, moved by `offset` months. */
export function monthStart(day: string, offset = 0): string {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

/** The month of `day` as whole weeks, Monday first, with the days of its neighbours that fill them. */
export function monthWeeks(day: string): string[][] {
  const next = monthStart(day, 1);
  const weeks: string[][] = [];
  for (let monday = weekStart(monthStart(day)); monday < next; monday = addDays(monday, 7))
    weeks.push(weekDays(monday));
  return weeks;
}

/** "December 2026". */
export function monthName(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export interface SeatCounts {
  status: string;
  endsAt: string;
  capacity: number;
  bookedCount: number;
}

/** Where a class stands for someone who wants a place. */
export type SeatState = "cancelled" | "ended" | "full" | "open";

export function seatState(cls: SeatCounts, now: number): SeatState {
  if (cls.status === "cancelled") return "cancelled";
  if (new Date(cls.endsAt).getTime() <= now) return "ended";
  return cls.bookedCount >= cls.capacity ? "full" : "open";
}
