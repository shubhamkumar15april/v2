// The ready-made periods of the Reports screen. Days are branch-local calendar days (YYYY-MM-DD).
import { addDaysIso } from "@/shared/lib/format";

export const REPORT_PERIODS = [
  { id: "last_30_days", label: "Last 30 days" },
  { id: "this_month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "this_year", label: "This financial year" },
  { id: "last_year", label: "Last financial year" },
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number]["id"];

const firstOf = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-01`;

/** The first and last day of a period. "This …" ends today; `startMonth` is the branch's financial year start. */
export function periodWindow(
  period: ReportPeriod,
  today: string,
  startMonth: number,
): { fromDay: string; toDay: string } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const thisMonth = firstOf(year, month);
  const financialYear = month < startMonth ? year - 1 : year;
  const thisYear = firstOf(financialYear, startMonth);
  switch (period) {
    case "last_30_days":
      return { fromDay: addDaysIso(today, -29), toDay: today };
    case "this_month":
      return { fromDay: thisMonth, toDay: today };
    case "last_month":
      return {
        fromDay: month === 1 ? firstOf(year - 1, 12) : firstOf(year, month - 1),
        toDay: addDaysIso(thisMonth, -1),
      };
    case "this_year":
      return { fromDay: thisYear, toDay: today };
    case "last_year":
      return { fromDay: firstOf(financialYear - 1, startMonth), toDay: addDaysIso(thisYear, -1) };
  }
}
