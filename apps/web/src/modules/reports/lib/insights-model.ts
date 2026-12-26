// The figures of the Analytics page that are worked out from the daily check-in counts. Days are branch-local
// calendar days (YYYY-MM-DD).
import { addDaysIso } from "@/shared/lib/format";

export interface DayCount {
  day: string;
  count: number;
}

/** One column of the check-in chart: a day, or a week once the period is too long for days. */
export interface CheckInColumn {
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
  columns: CheckInColumn[];
  weekly: boolean;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONGEST_DAILY_CHART = 31;
/** No period is longer than a financial year; a wrong window must not draw forever. */
const MOST_DAYS = 370;

/** 0 for Monday to 6 for Sunday. */
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The answer lists only days with a check-in; the days between had none, and count towards the averages. */
export function checkInFigures(series: readonly DayCount[], fromDay: string, toDay: string): CheckInFigures {
  const counts = new Map(series.map((point) => [point.day, point.count]));
  const days: DayCount[] = [];
  for (let day = fromDay; day <= toDay && days.length < MOST_DAYS; day = addDaysIso(day, 1)) {
    days.push({ day, count: counts.get(day) ?? 0 });
  }
  const total = days.reduce((sum, point) => sum + point.count, 0);
  const busiestDay = days.reduce<DayCount | null>(
    (best, point) => (point.count > (best?.count ?? 0) ? point : best),
    null,
  );

  const weekly = days.length > LONGEST_DAILY_CHART;
  const columns: CheckInColumn[] = [];
  for (const point of days) {
    const last = columns[columns.length - 1];
    if (weekly && last && weekdayOf(point.day) !== 0) {
      last.toDay = point.day;
      last.count += point.count;
    } else {
      columns.push({ fromDay: point.day, toDay: point.day, count: point.count });
    }
  }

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
    columns,
    weekly,
  };
}

/** "12" or "3.4": one decimal only when it says something. */
export function formatAverage(value: number): string {
  // A few check-ins in a long period are not none.
  if (value > 0 && value < 0.05) return "under 0.1";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
