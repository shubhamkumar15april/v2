// The all-branches comparison: periods and the demo store's version of GET /branches/overview.
import { holdsSeat } from "@/demo/demo-desk";
import type { DemoState } from "@/demo/types";
import { addDaysIso } from "@/shared/lib/format";
import { dayInZone } from "@/shared/lib/zoned-time";
import type { BranchOverviewItem, BranchOverviewTotal } from "../api/branches";

export const COMPARISON_PERIODS = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "last-30-days", label: "Last 30 days" },
] as const;
export type ComparisonPeriod = (typeof COMPARISON_PERIODS)[number]["id"];

/** The figures a branch and a currency's total have in common. */
export type ComparisonFigures = Omit<BranchOverviewTotal, "branches" | "currency">;

/** Booked places as a share of all places, or null when no class ran. */
export function classFillPercent({ classBooked, classCapacity }: ComparisonFigures): number | null {
  return classCapacity > 0 ? Math.round((classBooked / classCapacity) * 100) : null;
}

/** First and last day of a period, counted from `today` (`YYYY-MM-DD`). */
export function periodDays(period: ComparisonPeriod, today: string): { fromDay: string; toDay: string } {
  if (period === "last-30-days") return { fromDay: addDaysIso(today, -29), toDay: today };
  const firstOfMonth = `${today.slice(0, 8)}01`;
  if (period === "this-month") return { fromDay: firstOfMonth, toDay: today };
  const toDay = addDaysIso(firstOfMonth, -1);
  return { fromDay: `${toDay.slice(0, 8)}01`, toDay };
}

/** The server's default for a branch that has not set its own renewal window; the demo store has no such setting. */
const DEMO_RENEWAL_WINDOW_DAYS = 14;

/** The demo branch's row, by the same rules as the server's query. */
export function demoOverviewItem(state: DemoState, period: ComparisonPeriod): BranchOverviewItem {
  const { branch, todayGymDay: today } = state;
  const { fromDay, toDay } = periodDays(period, today);
  const within = (day: string) => day >= fromDay && day <= toDay;
  const at = (iso: string) => within(dayInZone(new Date(iso), branch.timeZone));
  const sum = (rows: readonly { amountMinor: number }[]) => rows.reduce((total, row) => total + row.amountMinor, 0);
  const current = state.memberships.filter((m) => m.status === "active" && m.startDate <= today && m.endDate >= today);
  const renewed = new Set(state.memberships.map((m) => m.previousMembershipId));
  const windowEnd = addDaysIso(today, DEMO_RENEWAL_WINDOW_DAYS);
  const classes = state.classes.filter((c) => c.status !== "cancelled" && at(c.startsAt));
  const classIds = new Set(classes.map((c) => c.id));
  return {
    branchId: branch.id,
    name: branch.name,
    currency: branch.currency,
    isCurrent: true,
    closedAt: null,
    fromDay,
    toDay,
    activeMembers: new Set(current.map((m) => m.memberId)).size,
    checkIns: state.attendance.filter((a) => within(a.gymDay)).length,
    paymentsMinor: sum(state.payments.filter((p) => at(p.receivedAt))),
    refundsMinor: sum(state.refunds.filter((r) => at(r.createdAt))),
    expensesMinor: 0, // The demo store keeps no expenses.
    newMembers: state.members.filter((m) => at(m.createdAt)).length,
    // The demo store does not record when a renewal was sold, so its start day stands in.
    renewals: state.memberships.filter((m) => m.previousMembershipId !== null && within(m.startDate)).length,
    expiringSoon: state.memberships.filter(
      (m) =>
        m.status === "active" &&
        m.cancelEffectiveDate === null &&
        m.endDate >= today &&
        m.endDate <= windowEnd &&
        !renewed.has(m.id),
    ).length,
    classBooked: state.bookings.filter((b) => holdsSeat(b) && classIds.has(b.classId)).length,
    classCapacity: classes.reduce((total, c) => total + c.capacity, 0),
    openIncidents: 0,
  };
}
