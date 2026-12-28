// The figures of GET /insights/summary, from the totals of each day. Mirrored by InsightsFigures in .NET.
import { addDays } from "./dates";

/** A branch-local day on which something was recorded. */
export interface InsightsDay {
  day: string;
  payments: number;
  refunds: number;
  expenses: number;
  visits: number;
}

function totals(days: readonly InsightsDay[]) {
  const sum = (key: Exclude<keyof InsightsDay, "day">) => days.reduce((total, entry) => total + entry[key], 0);
  const grossPaymentsMinor = sum("payments");
  const refundsMinor = sum("refunds");
  return {
    grossPaymentsMinor,
    refundsMinor,
    netCashCollectedMinor: grossPaymentsMinor - refundsMinor,
    netExpensesMinor: sum("expenses"),
    checkInsCount: sum("visits"),
  };
}

/** `days` in order, from `previousFrom` (or `fromDay` when the period is not compared) to the period's last day. */
export function insightsFigures(days: readonly InsightsDay[], fromDay: string, previousFrom: string | null) {
  const current = days.filter((entry) => entry.day >= fromDay);
  return {
    ...totals(current),
    attendanceSeries: current.filter((entry) => entry.visits > 0).map(({ day, visits }) => ({ day, count: visits })),
    moneySeries: current
      .filter((entry) => entry.payments !== 0 || entry.refunds !== 0)
      .map(({ day, payments, refunds }) => ({ day, netCashCollectedMinor: payments - refunds })),
    ...(previousFrom === null
      ? {}
      : {
          previous: {
            fromDay: previousFrom,
            toDay: addDays(fromDay, -1),
            ...totals(days.filter((entry) => entry.day < fromDay)),
          },
        }),
  };
}
