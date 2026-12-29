// Owner and manager alerts (GET /alerts): plan expiries, overdue dues, members without an active plan and failed
// payments, and daily jobs that did not run. Read by the app-shell bell and the dashboard; demo mode computes the same shape from the demo store.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import { DEMO_RENEWAL_WINDOW_DAYS, demoEndingSoon } from "@/demo/demo-renewals";
import type { DemoState, DerivedMemberStatus } from "@/demo/types";
import { formatDate } from "@/shared/lib/format";

export type OwnerAlerts = components["schemas"]["OwnerAlertsDto"];

/** The four alert kinds an owner can switch on or off (Settings → Desk layout → Alerts). */
export type AlertKind = "planExpiries" | "dues" | "inactiveMembers" | "failedPayments";

export const ALERT_KINDS: readonly { id: AlertKind; label: string; description: string }[] = [
  {
    id: "planExpiries",
    label: "Plan expiries",
    description: "Active plans ending inside the renewal window that nobody has renewed yet.",
  },
  { id: "dues", label: "Overdue dues", description: "Unpaid invoices past their due date." },
  {
    id: "inactiveMembers",
    label: "Inactive members",
    description: "Members whose plan has expired, is frozen, or who have no plan.",
  },
  {
    id: "failedPayments",
    label: "Failed payments",
    description: "Payment gateway events in the last 7 days that failed or matched no open invoice.",
  },
];

/** GET /alerts (Owner and Manager only). */
export async function getOwnerAlerts(apiFetch: ApiFetch): Promise<OwnerAlerts> {
  const { data } = await apiFetch<OwnerAlerts>("/api/v1/alerts");
  return data;
}

export interface AlertLine {
  /**
   * Only an `AlertKind` has a switch. Nobody should turn off hearing that memberships are no longer updated, that
   * something waits for them, that cash is missing or that an account was locked.
   */
  kind: AlertKind | "backgroundJobs" | "approvals" | "cashShortages" | "accountSecurity";
  count: number;
  title: string;
  detail: string;
  href: string;
  tone: "warning" | "danger";
}

const APPROVAL_NAMES: Record<OwnerAlerts["approvals"]["items"][number]["kind"], string> = {
  refund: "A refund",
  discount: "A discount",
  void: "A voided invoice",
  expense: "An expense",
  owner: "A new Owner",
};
/** What account security reports besides locked accounts. */
const CHANGES: ReadonlySet<string> = new Set(["role.assigned", "organization.rule_changed"]);

/** Turns the alert counts into the lines the bell and dashboard show, skipping kinds that are off or empty. */
export function alertLines(
  alerts: OwnerAlerts,
  enabled: Readonly<Record<AlertKind, boolean>>,
  formatMoney: (minor: number, currency: string) => string,
): AlertLine[] {
  const lines: AlertLine[] = [];
  const { expiringPlans, overdueDues, inactiveMembers, failedPayments, backgroundJobs } = alerts;
  const { approvals, cashShortages, accountSecurity } = alerts;
  for (const { job, state, lastSucceededAt } of backgroundJobs.items) {
    if (state === "ok") continue;
    const what = job === "membership_lifecycle" ? "Daily membership update" : "Daily ledger check";
    lines.push({
      kind: "backgroundJobs",
      count: 1,
      title: `${what} ${state === "late" ? "has stopped" : "is failing"}`,
      detail: `Last finished ${lastSucceededAt ? formatDate(lastSucceededAt) : "never"}. Tell whoever runs Forge for you.`,
      href: job === "membership_lifecycle" ? "/renewals" : "/billing",
      tone: "danger",
    });
  }
  const [oldest] = approvals.items;
  if (oldest) {
    const { amountMinor, currency, requestedByName } = oldest;
    const amount = amountMinor !== null && currency ? ` of ${formatMoney(amountMinor, currency)}` : "";
    lines.push({
      kind: "approvals",
      count: approvals.count,
      title: `${approvals.count} request${approvals.count === 1 ? "" : "s"} to approve`,
      detail: `${APPROVAL_NAMES[oldest.kind]}${amount}, asked for by ${requestedByName ?? "somebody who left"}`,
      href: "/approvals",
      tone: "warning",
    });
  }
  const [shortage] = cashShortages.items;
  if (shortage)
    lines.push({
      kind: "cashShortages",
      count: cashShortages.count,
      title: cashShortages.count === 1 ? "Cash was missing" : `Cash was missing ${cashShortages.count} times`,
      detail: `${formatMoney(shortage.shortMinor, alerts.currency)} at closing on ${formatDate(shortage.closedAt)}, by ${shortage.closedByName ?? "somebody who left"}`,
      href: "/counter",
      tone: "danger",
    });
  const [newest] = accountSecurity.items;
  if (newest) {
    const locked = accountSecurity.items.some((item) => !CHANGES.has(item.action));
    const name = newest.personName ?? "Somebody";
    lines.push({
      kind: "accountSecurity",
      count: accountSecurity.count,
      title: locked
        ? "An account was locked"
        : newest.action === "organization.rule_changed"
          ? "A safety rule was changed"
          : "New access to everything",
      detail:
        newest.action === "role.assigned"
          ? `${name} became ${newest.role === "org_head" ? "the Organization Head" : "an Owner"}`
          : newest.action === "organization.rule_changed"
            ? `${name} changed the organization's safety rules`
            : `${name}, after wrong passwords or codes`,
      href: "/audit",
      tone: locked ? "danger" : "warning",
    });
  }
  if (enabled.planExpiries && expiringPlans.count > 0)
    lines.push({
      kind: "planExpiries",
      count: expiringPlans.count,
      title: `${expiringPlans.count} plan${expiringPlans.count === 1 ? "" : "s"} expiring`,
      detail: `Within ${expiringPlans.windowDays} days, not renewed`,
      href: "/renewals",
      tone: "warning",
    });
  if (enabled.dues && overdueDues.count > 0)
    lines.push({
      kind: "dues",
      count: overdueDues.count,
      title: `${overdueDues.count} overdue invoice${overdueDues.count === 1 ? "" : "s"}`,
      detail: `${formatMoney(overdueDues.outstandingMinor, alerts.currency)} outstanding`,
      href: "/billing",
      tone: "danger",
    });
  if (enabled.inactiveMembers && inactiveMembers.count > 0)
    lines.push({
      kind: "inactiveMembers",
      count: inactiveMembers.count,
      title: `${inactiveMembers.count} member${inactiveMembers.count === 1 ? "" : "s"} without an active plan`,
      detail: `${inactiveMembers.expired} expired · ${inactiveMembers.frozen} frozen · ${inactiveMembers.noPlan} no plan`,
      href: "/members?status=not_active",
      tone: "warning",
    });
  if (enabled.failedPayments && failedPayments.count > 0)
    lines.push({
      kind: "failedPayments",
      count: failedPayments.count,
      title: `${failedPayments.count} failed payment${failedPayments.count === 1 ? "" : "s"}`,
      detail: `Gateway events in the last ${failedPayments.days} days`,
      href: "/billing/pay-now",
      tone: "danger",
    });
  return lines;
}

/** Demo-store version of GET /alerts (same rules; demo has no payment gateway, so no failed payments). */
export function demoOwnerAlerts(
  state: DemoState,
  helpers: {
    getDerivedMemberStatus: (memberId: string) => DerivedMemberStatus;
    getInvoiceOutstandingMinor: (invoiceId: string) => number;
  },
): OwnerAlerts {
  const today = state.todayGymDay;
  const members = new Map(state.members.map((m) => [m.id, m]));
  const planName = (versionId: string) =>
    state.plans.find((p) => p.versions.some((v) => v.id === versionId))?.name ?? "Membership plan";
  const name = (memberId: string) => {
    const m = members.get(memberId);
    return m ? `${m.firstName} ${m.lastName}`.trim() : memberId;
  };
  const expiring = demoEndingSoon(state).sort((a, b) => a.endDate.localeCompare(b.endDate) || a.id.localeCompare(b.id));
  const overdue = state.invoices
    .filter((i) => i.status !== "void" && i.dueDate < today && members.get(i.memberId)?.status !== "anonymized")
    .map((i) => ({ invoice: i, outstanding: helpers.getInvoiceOutstandingMinor(i.id) }))
    .filter((row) => row.outstanding > 0)
    .sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate) || a.invoice.id.localeCompare(b.invoice.id));
  const counts = { expired: 0, frozen: 0, none: 0 };
  for (const m of state.members) {
    if (m.status !== "active") continue;
    const status = helpers.getDerivedMemberStatus(m.id);
    if (status === "expired" || status === "frozen" || status === "none") counts[status] += 1;
  }
  return {
    gymDay: today,
    currency: state.branch.currency,
    expiringPlans: {
      count: expiring.length,
      windowDays: DEMO_RENEWAL_WINDOW_DAYS,
      items: expiring.slice(0, 5).map((s) => ({
        membershipId: s.id,
        memberId: s.memberId,
        memberCode: members.get(s.memberId)?.memberCode ?? "",
        memberName: name(s.memberId),
        planName: planName(s.planVersionId),
        endDate: s.endDate,
      })),
    },
    overdueDues: {
      count: overdue.length,
      outstandingMinor: overdue.reduce((sum, row) => sum + row.outstanding, 0),
      items: overdue.slice(0, 5).map(({ invoice, outstanding }) => ({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        memberId: invoice.memberId,
        memberCode: members.get(invoice.memberId)?.memberCode ?? "",
        memberName: name(invoice.memberId),
        dueDate: invoice.dueDate,
        outstandingMinor: outstanding,
        currency: invoice.currency,
      })),
    },
    inactiveMembers: {
      count: counts.expired + counts.frozen + counts.none,
      expired: counts.expired,
      frozen: counts.frozen,
      noPlan: counts.none,
    },
    failedPayments: { count: 0, days: 7, items: [] },
    backgroundJobs: { count: 0, items: [] },
    approvals: { count: 0, items: [] },
    cashShortages: { count: 0, days: 7, items: [] },
    accountSecurity: { count: 0, days: 2, items: [] },
  };
}
