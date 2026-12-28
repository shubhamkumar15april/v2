// What needs somebody's attention at this branch, once each. The bell and the Gym desk show this same list, so they
// never disagree or count one problem twice: the owner alerts (GET /alerts) come first, and the overview's counters
// (GET /overview) add what those alerts do not cover.
import type { DemoState } from "@/demo/types";
import { addDaysIso } from "@/shared/lib/format";
import type { AlertLine } from "./alerts";

/** The overview counters the list needs; every desk role may read them. */
export interface DeskCounts {
  currency: string;
  openInvoices: number;
  outstandingMinor: number;
  renewalsDue: number;
  followUpsDue: number;
  overdueMaintenance: number;
}

export interface AttentionLine {
  id: string;
  title: string;
  detail: string;
  href: string;
  actionLabel: string;
  tone: "danger" | "warning" | "info";
}

const OWNER_ACTION: Record<AlertLine["kind"], string> = {
  planExpiries: "Renew",
  dues: "Collect",
  inactiveMembers: "Review",
  failedPayments: "Review",
  backgroundJobs: "Check",
};
const TONE_ORDER = { danger: 0, warning: 1, info: 2 } as const;
const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function attentionLines({
  ownerLines,
  showsDues,
  desk,
  formatMoney,
}: {
  /** Null for roles without owner alerts, and while those alerts are not there (loading or failed). */
  ownerLines: readonly AlertLine[] | null;
  /** The owner's "Overdue dues" switch; true for roles without owner alerts. */
  showsDues: boolean;
  /** Null until the overview has loaded. */
  desk: DeskCounts | null;
  formatMoney: (minor: number, currency: string) => string;
}): AttentionLine[] {
  const lines: AttentionLine[] = (ownerLines ?? []).map((line) => ({
    id: line.kind,
    title: line.title,
    detail: line.detail,
    href: line.href,
    actionLabel: OWNER_ACTION[line.kind],
    tone: line.tone,
  }));
  if (desk) {
    const overdueShown = lines.some((line) => line.id === "dues");
    if (desk.openInvoices > 0 && showsDues && !overdueShown)
      lines.push({
        id: "unpaid",
        title: counted(desk.openInvoices, "unpaid invoice"),
        detail: `${formatMoney(desk.outstandingMinor, desk.currency)} outstanding${ownerLines ? ", none overdue" : ""}`,
        href: "/billing",
        actionLabel: "Collect",
        tone: ownerLines ? "info" : "warning",
      });
    // The owner alerts already count the plans about to end.
    if (!ownerLines && desk.renewalsDue > 0)
      lines.push({
        id: "renewals",
        title: counted(desk.renewalsDue, "membership to renew", "memberships to renew"),
        detail: "Ending soon or just ended",
        href: "/renewals",
        actionLabel: "Renew",
        tone: "warning",
      });
    if (desk.followUpsDue > 0)
      lines.push({
        id: "leads",
        title: counted(desk.followUpsDue, "lead follow-up due", "lead follow-ups due"),
        detail: "Promised for today or earlier",
        href: "/leads?followUpDue=true",
        actionLabel: "Open",
        tone: "warning",
      });
    if (desk.overdueMaintenance > 0)
      lines.push({
        id: "maintenance",
        title: counted(desk.overdueMaintenance, "overdue equipment task"),
        detail: "Past the planned date",
        href: "/assets",
        actionLabel: "Inspect",
        tone: "danger",
      });
  }
  // Array.sort is stable: inside one tone the order above stays.
  return lines.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}

/** Demo Mode: memberships ending within the next 14 days that nobody has renewed. */
export function demoRenewalsDue(state: DemoState): DemoState["memberships"] {
  const today = state.todayGymDay;
  const windowEnd = addDaysIso(today, 14);
  const renewed = new Set(state.memberships.map((m) => m.previousMembershipId).filter(Boolean));
  return state.memberships.filter(
    (m) =>
      m.status !== "cancelled" &&
      m.status !== "expired" &&
      m.endDate >= today &&
      m.endDate <= windowEnd &&
      !renewed.has(m.id),
  );
}

/** Demo Mode's version of the overview counters (it has no leads or equipment tasks). */
export function demoDeskCounts(state: DemoState, getOutstandingMinor: (invoiceId: string) => number): DeskCounts {
  const open = state.invoices
    .filter((invoice) => invoice.status !== "void")
    .map((invoice) => getOutstandingMinor(invoice.id))
    .filter((outstanding) => outstanding > 0);
  return {
    currency: state.branch.currency,
    openInvoices: open.length,
    outstandingMinor: open.reduce((sum, outstanding) => sum + outstanding, 0),
    renewalsDue: demoRenewalsDue(state).length,
    followUpsDue: 0,
    overdueMaintenance: 0,
  };
}
