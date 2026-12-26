import type React from "react";
import Link from "next/link";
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
export function KpiSection(props: CommandCenterProps & { isOwnerOrManager: boolean }) {
  const { isOwnerOrManager } = props;
  const { prefs } = useCustomization();
  const allKpis: {
    id: DashboardKpiId;
    label: string;
    value: string;
    context: string;
    href: string;
    extra?: React.ReactNode;
  }[] = [
    {
      id: "revenue",
      label: props.revenueLabel,
      value: formatMoneyMinor(props.monthlyRevenueMinor, props.currency),
      context: "Payments net of refunds",
      href: "/insights",
    },
    {
      id: "activeMembers",
      label: "Active members",
      value: String(props.activeMembers),
      context: props.activeMembersContext,
      href: "/members?status=active",
    },
    {
      id: "attendance",
      label: "Check-ins today",
      value: String(props.checkInsToday),
      context: props.attendanceContext,
      href: "/attendance",
      extra: <MiniBars series={props.checkInSeries} />,
    },
    {
      id: "outstanding",
      label: "Outstanding dues",
      value: formatMoneyMinor(props.outstandingMinor, props.currency),
      context: "Pending member invoices",
      href: "/billing",
      extra:
        props.paymentIssuesCount > 0 ? (
          <span className="self-start rounded-md border border-[var(--color-warning)]/20 bg-[var(--color-warning-bg)] px-2 py-0.5 text-xs font-medium text-[var(--color-warning-text)] tabular-nums">
            {plural(props.paymentIssuesCount, "invoice")}
          </span>
        ) : null,
    },
  ];
  // Revenue is Owner/Manager only (spec role matrix: Insights and reports); reception sees operational cards.
  const visibleKpis = allKpis.filter(
    (k) => !prefs.dashboard.hiddenKpis.includes(k.id) && (k.id !== "revenue" || isOwnerOrManager),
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
      className={visibleKpis.length === 0 ? "" : cn("grid gap-3 sm:gap-5", kpiGridCols)}
    >
      {visibleKpis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 text-xs text-[var(--color-text-secondary)]">
          All KPI cards are hidden. Open <strong>Customize desk</strong> to toggle individual metrics back on.
        </div>
      ) : (
        visibleKpis.map((kpi) => (
          <Link
            key={kpi.id}
            href={kpi.href}
            className="glass-panel flex min-h-[104px] min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--color-border)] p-4 transition-colors hover:border-[var(--color-border-strong)]"
          >
            <span className="min-w-0 self-start">
              <span className="block text-sm text-[var(--color-text-secondary)]">{kpi.label}</span>
              <span className="font-display mt-1 block text-[22px] leading-8 font-semibold tracking-tight text-[var(--color-text-primary)] tabular-nums">
                {kpi.value}
              </span>
              <span className="mt-0.5 block text-xs text-[var(--color-text-secondary)]">{kpi.context}</span>
            </span>
            {kpi.extra}
          </Link>
        ))
      )}
    </section>
  );
}
