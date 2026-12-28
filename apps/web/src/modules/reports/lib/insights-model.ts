// The figures of the Analytics page that are worked out from the daily check-in counts. Days are branch-local
// calendar days (YYYY-MM-DD).
import { addDaysIso } from "@/shared/lib/format";

export interface DayCount {
  day: string;
  count: number;
}

export interface MoneyDay {
  day: string;
  netCashCollectedMinor: number;
}

/** One column of a chart: a day, or a week once the period is too long for days. */
export interface PeriodColumn {
  fromDay: string;
  toDay: string;
  count: number;
}

export interface CheckInFigures {
  total: number;
  /** Per calendar day of the period, days without a check-in included. */
  dailyAverage: number;
  busiestDay: DayCount | null;
  /** Average check-ins on each weekday, Monday first. Null while the period is shorter than a week. */
  weekdays: { label: string; average: number }[] | null;
  days: DayCount[];
  columns: PeriodColumn[];
  weekly: boolean;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONGEST_DAILY_CHART = 31;
/** No period is longer than a financial year; a wrong window must not draw forever. */
const MOST_DAYS = 370;

/** 0 for Monday to 6 for Sunday. */
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Every day of the period, with 0 for the days the answer leaves out. */
export function everyDay(series: readonly DayCount[], fromDay: string, toDay: string): DayCount[] {
  const counts = new Map(series.map((point) => [point.day, point.count]));
  const days: DayCount[] = [];
  for (let day = fromDay; day <= toDay && days.length < MOST_DAYS; day = addDaysIso(day, 1)) {
    days.push({ day, count: counts.get(day) ?? 0 });
  }
  return days;
}

export const isWeekly = (days: readonly DayCount[]) => days.length > LONGEST_DAILY_CHART;

export function columnsOf(days: readonly DayCount[]): PeriodColumn[] {
  const weekly = isWeekly(days);
  const columns: PeriodColumn[] = [];
  for (const point of days) {
    const last = columns[columns.length - 1];
    if (weekly && last && weekdayOf(point.day) !== 0) {
      last.toDay = point.day;
      last.count += point.count;
    } else {
      columns.push({ fromDay: point.day, toDay: point.day, count: point.count });
    }
  }
  return columns;
}

/** The days without a check-in count towards the averages. */
export function checkInFigures(series: readonly DayCount[], fromDay: string, toDay: string): CheckInFigures {
  const days = everyDay(series, fromDay, toDay);
  const total = days.reduce((sum, point) => sum + point.count, 0);
  const busiestDay = days.reduce<DayCount | null>(
    (best, point) => (point.count > (best?.count ?? 0) ? point : best),
    null,
  );

  const weekdays =
    days.length < 7
      ? null
      : WEEKDAYS.map((label, index) => {
          const same = days.filter((point) => weekdayOf(point.day) === index);
          return { label, average: same.reduce((sum, point) => sum + point.count, 0) / same.length };
        });

  return {
    total,
    dailyAverage: days.length > 0 ? total / days.length : 0,
    busiestDay,
    weekdays,
    days,
    columns: columnsOf(days),
    weekly: isWeekly(days),
  };
}

/**
 * How a total compares with the one of the days before, in words: "12% more than ₹4,000". A share of nothing, or of a
 * loss, says nothing, so then only the earlier figure is given.
 */
export function comparedWith(current: number, previous: number, show: (value: number) => string): string {
  if (current === previous) return "The same as";
  if (previous <= 0 || current < 0) return `Compared with ${show(previous)} in`;
  const percent = Math.round((Math.abs(current - previous) / previous) * 100);
  const size = percent === 0 ? "Slightly" : `${percent}%`;
  return `${size} ${current > previous ? "more" : "less"} than ${show(previous)} in`;
}

/** "12" or "3.4": one decimal only when it says something. */
export function formatAverage(value: number): string {
  // A few check-ins in a long period are not none.
  if (value > 0 && value < 0.05) return "under 0.1";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
