import { useCan } from "@/shared/auth/access";
import type React from "react";
import Link from "next/link";
import { ReceiptText, UserCheck, Users, Wallet, type LucideIcon } from "lucide-react";
import { formatMoneyMinor } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { useCustomization, type DashboardKpiId } from "@/shared/customization/preferences";
import { plural, shortDay, type CheckInPoint, type CommandCenterProps } from "./model";

/** The last days of check-ins as small bars; the figure beside it carries the number. */
function MiniBars({ series }: { series: readonly CheckInPoint[] }) {
  const recent = [...series].sort((a, b) => a.day.localeCompare(b.day)).slice(-14);
  if (recent.length < 2) return null;
  const max = Math.max(1, ...recent.map((point) => point.count));
  return (
    <span
      role="img"
      aria-label={`Check-ins per day, ${shortDay(recent[0]!.day)} to ${shortDay(recent[recent.length - 1]!.day)}`}
      className="flex h-9 items-end gap-[3px]"
    >
      {recent.map((point) => (
        <span
          key={point.day}
          className="w-1 rounded-t-sm bg-[var(--color-chart)]"
          style={{ height: `${Math.max(8, (point.count / max) * 100)}%` }}
        />
      ))}
    </span>
  );
}

/** Row 1: the key figures, each a link to its list. */
export function KpiSection(props: CommandCenterProps) {
  const can = useCan();
  const { prefs } = useCustomization();
  const allKpis: {
    id: DashboardKpiId;
    label: string;
    /** Null while it is still on its way. */
    value: string | null;
    context: string;
    href: string;
    icon: LucideIcon;
    extra?: React.ReactNode;
  }[] = [
    {
      id: "revenue",
      label: props.revenueLabel,
      value: props.waitingFor?.figures ? null : formatMoneyMinor(props.monthlyRevenueMinor, props.currency),
      context: "Payments net of refunds",
      href: "/insights",
      icon: Wallet,
    },
    {
      id: "activeMembers",
      label: "Active members",
      value: String(props.activeMembers),
      context: props.activeMembersContext,
      href: "/members?status=active",
      icon: Users,
    },
    {
      id: "attendance",
      label: "Check-ins today",
      value: String(props.checkInsToday),
      context: props.attendanceContext,
      href: "/attendance",
      icon: UserCheck,
      extra: <MiniBars series={props.checkInSeries} />,
    },
    {
      id: "outstanding",
      label: "Outstanding dues",
      value: formatMoneyMinor(props.outstandingMinor, props.currency),
      context: "Pending member invoices",
      href: "/billing",
      icon: ReceiptText,
      extra:
        props.paymentIssuesCount > 0 ? (
          <span className="rounded-full bg-[var(--color-warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--color-warning-text)] tabular-nums">
            {plural(props.paymentIssuesCount, "invoice")}
          </span>
        ) : null,
    },
  ];
  // Revenue belongs to the reports (spec role matrix); without them only the operational cards are shown.
  const visibleKpis = allKpis.filter(
    (k) => !prefs.dashboard.hiddenKpis.includes(k.id) && (k.id !== "revenue" || can("reports.read")),
  );
  const kpiGridCols =
    visibleKpis.length <= 2
      ? "grid-cols-2"
      : visibleKpis.length === 3
        ? "@lg:grid-cols-3"
        : "grid-cols-2 @4xl:grid-cols-4";
  return (
    <section
      aria-label="Key business metrics"
      className={visibleKpis.length === 0 ? "" : cn("stat-strip", kpiGridCols)}
    >
      {visibleKpis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 text-xs text-[var(--color-text-secondary)]">
          All KPI cards are hidden. Open <strong>Customize desk</strong> to toggle individual metrics back on.
        </div>
      ) : (
        visibleKpis.map(({ icon: Icon, ...kpi }) => (
          <Link key={kpi.id} href={kpi.href} className="flex min-w-0 flex-col p-4 transition-colors @4xl:p-5">
            <>
              <span className="flex items-center gap-2 text-sm text-[var(--color-text-secondary)]">
                <Icon className="h-4 w-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                {kpi.label}
              </span>
              <span className="mt-2 flex min-w-0 flex-wrap items-end justify-between gap-x-3 gap-y-1">
                <span className="stat-value font-display block text-[22px] leading-8 @4xl:text-[26px] font-semibold tracking-tight text-[var(--color-text-primary)] tabular-nums">
                  {kpi.value ?? (
                    <span
                      role="img"
                      aria-label="Loading"
                      className="inline-block h-6 w-24 animate-pulse rounded-md bg-[var(--color-bg-subtle)] align-middle"
                    />
                  )}
                </span>
                {kpi.extra}
              </span>
              <span className="mt-0.5 block text-xs text-[var(--color-text-secondary)]">{kpi.context}</span>
            </>
          </Link>
        ))
      )}
    </section>
  );
}
