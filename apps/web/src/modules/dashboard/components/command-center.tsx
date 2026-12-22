"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  CreditCard,
  Dumbbell,
  Fingerprint,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { DeskLayoutControls } from "@/modules/organization";
import { formatMoneyMinor } from "@/shared/lib/format";
import { isDemoMode } from "@/shared/config/mode";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import {
  ALL_DASHBOARD_SECTIONS,
  ALL_QUICK_ACTIONS,
  DEFAULT_QUICK_ACTION_HREFS,
  useCustomization,
  type DashboardKpiId,
  type DashboardSectionId,
} from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { useOwnerAlerts } from "@/shared/layout/use-owner-alerts";
import { SummaryCard } from "@/shared/ui/summary-card";

export type TrendRange = "7D" | "30D" | "All";

/** Check-ins recorded on one calendar day (`day` is YYYY-MM-DD). */
export interface CheckInPoint {
  day: string;
  count: number;
}

const TREND_RANGES: TrendRange[] = ["7D", "30D", "All"];
const TREND_RANGE_DAYS: Record<TrendRange, number | null> = { "7D": 7, "30D": 30, All: null };

/** "8 Dec" for a calendar day. */
function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export interface AttentionItem {
  id: string;
  severity: "critical" | "warning" | "info" | "success";
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
}

export interface ScheduleItem {
  id: string;
  timeLabel: string;
  name: string;
  bookedCount: number;
  capacity: number;
  trainerName: string | null;
}

export interface WeeklyAttendanceDay {
  dayLabel: string;
  current: number;
  previous: number;
}

export interface ActivityFeedItem {
  id: string;
  timeAgo: string;
  title: string;
  detail: string;
  href?: string;
}

export interface OnboardingChecklistState {
  hasMember: boolean;
  hasPlan: boolean;
  hasClass: boolean;
  hasPaymentConfig: boolean;
  hasCheckIn: boolean;
}

export interface QuickCheckInMemberMatch {
  id: string;
  memberCode: string;
  displayName: string;
  phone?: string | null;
  derivedStatus: string;
}

export interface CommandCenterProps {
  ownerName: string;
  branchName: string;
  totalBranches?: number;
  staffCount?: number;
  dateLabel: string;
  currency: string;
  activeMembers: number;
  activeMembersTrendLabel: string;
  activeMembersTrendPositive: boolean | null;
  activeMembersContext: string;
  checkInsToday: number;
  attendanceTrendLabel: string;
  attendanceTrendPositive: boolean | null;
  attendanceContext: string;
  monthlyRevenueMinor: number;
  revenueTrendLabel: string;
  revenueTrendPositive: boolean | null;
  revenueContext: string;
  outstandingMinor: number;
  outstandingTrendLabel: string;
  outstandingTrendPositive: boolean | null;
  outstandingContext: string;
  renewalsDueCount: number;
  paymentIssuesCount: number;
  checkInSeries: CheckInPoint[];
  attentionItems: AttentionItem[];
  todaySchedule: ScheduleItem[];
  weeklyAttendance: WeeklyAttendanceDay[];
  activityFeed: ActivityFeedItem[];
  forecastRenewalsCount: number;
  forecastProjectedMinor: number | null;
  forecastProjectionTitle?: string;
  forecastProjectionSubtitle?: string;
  forecastChurnLabel: string;
  insightsObservations: { title: string; detail: string; tone: "positive" | "warning" | "neutral" }[];
  isFreshWorkspace: boolean;
  onboarding: OnboardingChecklistState;
  quickCheckInQuery?: string;
  onQuickCheckInQueryChange?: (value: string) => void;
  quickCheckInMatches?: QuickCheckInMemberMatch[];
  onQuickCheckInSubmit?: (memberId: string, displayName: string) => Promise<{ ok: boolean; message: string }>;
  error?: string | null;
  loading?: boolean;
}

function getSeverityDotClass(severity: AttentionItem["severity"]) {
  switch (severity) {
    case "critical":
      return "bg-[var(--color-danger)]";
    case "warning":
      return "bg-[var(--color-warning)]";
    case "info":
      return "bg-[var(--color-info)]";
    case "success":
      return "bg-[var(--color-success)]";
  }
}

export function CommandCenterView(props: CommandCenterProps) {
  const [range, setRange] = useState<TrendRange>("30D");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [checkInBusyId, setCheckInBusyId] = useState<string | null>(null);
  const [checkInStatus, setCheckInStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [deskSavedMsg, setDeskSavedMsg] = useState<string | null>(null);
  const [deskSavedErr, setDeskSavedErr] = useState<string | null>(null);

  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const { user } = useSession();
  const role = demo ? demoState.activeRole : (user?.role ?? null);
  const isOwnerOrManager = role === "owner" || role === "manager";
  const { prefs, branchDefaults, updatePrefs, saveAsBranchDefaults, savingBranchDefaults } = useCustomization();
  const ownerAlerts = useOwnerAlerts();

  /** Days inside the selected window, counted back from the latest recorded day (not the last N points). */
  const slicedSeries = useMemo(() => {
    const sorted = [...props.checkInSeries].sort((a, b) => a.day.localeCompare(b.day));
    const days = TREND_RANGE_DAYS[range];
    const last = sorted[sorted.length - 1];
    if (!last || days === null) return sorted;
    const from = new Date(`${last.day}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - (days - 1));
    const fromDay = from.toISOString().slice(0, 10);
    return sorted.filter((point) => point.day >= fromDay);
  }, [props.checkInSeries, range]);

  const seriesValues = useMemo(() => slicedSeries.map((point) => point.count), [slicedSeries]);
  const seriesTotal = useMemo(() => seriesValues.reduce((sum, v) => sum + v, 0), [seriesValues]);
  const seriesMax = Math.max(1, ...seriesValues);

  const chartCoords = useMemo(() => {
    const w = 640;
    const h = 190;
    const padX = 12;
    const padY = 16;
    const count = slicedSeries.length;
    if (count === 0)
      return { points: [] as { x: number; y: number; val: number; label: string }[], linePath: "", areaPath: "" };
    const pts = slicedSeries.map((pt, i) => {
      const x = count === 1 ? w / 2 : padX + (i / (count - 1)) * (w - padX * 2);
      const val = pt.count;
      const y = h - padY - (val / seriesMax) * (h - padY * 2);
      return { x, y, val, label: shortDay(pt.day) };
    });
    const linePath = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(h - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(h - padY).toFixed(1)} Z`;
    return { points: pts, linePath, areaPath };
  }, [slicedSeries, seriesMax]);

  const activePoint =
    hoverIdx !== null && chartCoords.points[hoverIdx]
      ? chartCoords.points[hoverIdx]
      : (chartCoords.points[chartCoords.points.length - 1] ?? null);

  const maxWeeklyAttendance = Math.max(1, ...props.weeklyAttendance.map((d) => Math.max(d.current, d.previous)));

  const onboardingSteps = [
    {
      label: "Create a membership plan",
      done: props.onboarding.hasPlan,
      href: role === "owner" ? "/plans" : "/overview",
    },
    { label: "Add your first member", done: props.onboarding.hasMember, href: "/members/new" },
    { label: "Create your first class", done: props.onboarding.hasClass, href: "/classes/new" },
    ...(isOwnerOrManager
      ? [{ label: "Configure payments", done: props.onboarding.hasPaymentConfig, href: "/settings/integrations" }]
      : []),
    { label: "Check in first member", done: props.onboarding.hasCheckIn, href: "/attendance" },
  ];
  const onboardingDoneCount = onboardingSteps.filter((s) => s.done).length;
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(props.dateLabel)
    ? new Date(`${props.dateLabel}T00:00:00Z`).toLocaleDateString("en-IN", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : props.dateLabel;
  const activeAttentionCount = props.attentionItems.filter(
    (item) => item.severity === "critical" || item.severity === "warning",
  ).length;

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-[22px]">
              Gym desk
            </h1>
            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
              <Building2 className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>{props.branchName}</span>
            </span>
            {props.totalBranches && props.totalBranches > 1 ? (
              <span className="rounded-lg border border-[var(--color-accent)]/30 bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                {props.totalBranches} branches active
              </span>
            ) : null}
          </div>
          <h2 className="sr-only">Overview</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>{formattedDate}</span>
          <span aria-hidden="true">·</span>
          <Link
            href="/renewals"
            className="rounded-md px-1.5 py-0.5 tabular-nums transition-colors hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            {props.renewalsDueCount} renewals due
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href="/billing"
            className="rounded-md px-1.5 py-0.5 tabular-nums transition-colors hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            {props.paymentIssuesCount} open invoices
          </Link>
          <button
            type="button"
            onClick={() => {
              setDeskSavedMsg(null);
              setDeskSavedErr(null);
              setCustomizeOpen(true);
            }}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-medium text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)] sm:min-h-8"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
            <span>Customize desk</span>
          </button>
        </div>
      </div>

      {ownerAlerts.enabled && ownerAlerts.alerts ? (
        <section aria-labelledby="owner-alerts-heading" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 id="owner-alerts-heading" className="text-sm font-semibold text-[var(--color-text-primary)]">
              Owner alerts
            </h2>
            <Link
              href="/settings/desk#alerts"
              className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
            >
              Manage alerts
            </Link>
          </div>
          {ownerAlerts.lines.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-[var(--color-border)] px-4 py-3 text-sm text-[var(--color-text-secondary)]">
              No owner alerts right now.
            </p>
          ) : (
            <div className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-4">
              {ownerAlerts.lines.map((line) => (
                <SummaryCard
                  key={line.kind}
                  label={line.title}
                  value={line.count}
                  hint={line.detail}
                  tone={line.tone}
                  href={line.href}
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {props.loading && !props.error ? (
        <div role="status" className="space-y-4" aria-busy="true" aria-label="Loading Gym Desk metrics">
          <div className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-[108px] animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4"
              />
            ))}
          </div>
          <div className="grid gap-5 @4xl:grid-cols-12">
            <div className="h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] @4xl:col-span-7" />
            <div className="h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] @4xl:col-span-5" />
          </div>
        </div>
      ) : (
        (() => {
          const quickActionIconMap = new Map<string, React.ComponentType<{ className?: string }>>([
            ["/members/new", Plus],
            ["/attendance", Fingerprint],
            ["/billing", CreditCard],
            ["/plans", RefreshCw],
            ["/classes/new", Calendar],
            ["/trainers", Dumbbell],
            ["/renewals", RefreshCw],
            ["/leads", UserPlus],
            ["/accounts", Shield],
            ["/members/import", Upload],
            ["/reports", BarChart3],
          ]);
          const roleAllowedQuickActions = ALL_QUICK_ACTIONS.filter((a) => {
            if (
              demo &&
              (a.href === "/members/import" || a.href === "/leads" || a.href === "/accounts" || a.href === "/reports")
            ) {
              return false;
            }
            if (
              !isOwnerOrManager &&
              (a.href === "/accounts" || a.href === "/reports" || a.href === "/members/import")
            ) {
              return false;
            }
            return true;
          });
          const activeQuickActions = roleAllowedQuickActions.filter((a) =>
            prefs.dashboard.quickActionHrefs.includes(a.href),
          );

          const allKpis: {
            id: DashboardKpiId;
            label: string;
            value: string;
            trend: string;
            positive: boolean | null;
            context: string;
            href: string;
            icon: React.ComponentType<{ className?: string }>;
          }[] = [
            {
              id: "activeMembers",
              label: "Active members",
              value: String(props.activeMembers),
              trend: props.activeMembersTrendLabel,
              positive: props.activeMembersTrendPositive,
              context: props.activeMembersContext,
              href: "/members?status=active",
              icon: Users,
            },
            {
              id: "attendance",
              label: "Today's attendance",
              value: String(props.checkInsToday),
              trend: props.attendanceTrendLabel,
              positive: props.attendanceTrendPositive,
              context: props.attendanceContext,
              href: "/attendance",
              icon: Fingerprint,
            },
            {
              id: "revenue",
              label: "Revenue",
              value: formatMoneyMinor(props.monthlyRevenueMinor, props.currency),
              trend: props.revenueTrendLabel,
              positive: props.revenueTrendPositive,
              context: props.revenueContext,
              href: "/insights",
              icon: BarChart3,
            },
            {
              id: "outstanding",
              label: "Outstanding dues",
              value: formatMoneyMinor(props.outstandingMinor, props.currency),
              trend: props.outstandingTrendLabel,
              positive: props.outstandingTrendPositive,
              context: props.outstandingContext,
              href: "/billing",
              icon: CreditCard,
            },
          ];
          // Revenue is Owner/Manager only (spec role matrix: Insights and reports); reception sees operational cards.
          const visibleKpis = allKpis.filter(
            (k) => !prefs.dashboard.hiddenKpis.includes(k.id) && (k.id !== "revenue" || isOwnerOrManager),
          );
          const kpiGridCols =
            visibleKpis.length <= 2
              ? "@lg:grid-cols-2"
              : visibleKpis.length === 3
                ? "@lg:grid-cols-3"
                : "@lg:grid-cols-2 @4xl:grid-cols-4";

          const sectionNodes: Record<DashboardSectionId, React.ReactNode> = {
            kpis: (
              <section
                aria-label="Key business metrics"
                className={visibleKpis.length === 0 ? "" : cn("grid gap-4", kpiGridCols)}
              >
                {visibleKpis.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 text-xs text-[var(--color-text-secondary)]">
                    All KPI cards are hidden. Open <strong>Customize desk</strong> to toggle individual metrics back on.
                  </div>
                ) : (
                  visibleKpis.map((kpi) => {
                    const KpiIcon = kpi.icon;
                    return (
                      <Link
                        key={kpi.id}
                        href={kpi.href}
                        className="glass-panel group flex min-h-[106px] flex-col justify-between rounded-2xl border border-[var(--color-border)] p-4 transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-hover)]/55"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium text-[var(--color-text-secondary)] group-hover:text-[var(--color-text-primary)]">
                            {kpi.label}
                          </p>
                          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-accent-text)]">
                            <KpiIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between gap-2">
                          <p className="font-display tabular-nums text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">
                            {kpi.value}
                          </p>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 text-xs font-semibold tabular-nums",
                              kpi.positive === true
                                ? "text-[var(--color-success-text)]"
                                : kpi.positive === false
                                  ? "text-[var(--color-warning-text)]"
                                  : "text-[var(--color-text-secondary)]",
                            )}
                          >
                            {kpi.positive === true ? (
                              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : kpi.positive === false ? (
                              <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : null}
                            <span>{kpi.trend}</span>
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-[var(--color-text-secondary)]">{kpi.context}</p>
                      </Link>
                    );
                  })
                )}
              </section>
            ),
            /* Row 2: Front-Desk Quick Check-In + Desk Operating Instructions & Setup */
            frontDesk: (
              <div className="grid min-w-0 gap-5 @4xl:grid-cols-12">
                <Card className="flex flex-col justify-between space-y-3.5 @4xl:col-span-7">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle>Front-desk check-in &amp; shift hub</CardTitle>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          Admit members at reception or inspect today&apos;s queue
                        </p>
                      </div>
                      <Link
                        href="/attendance"
                        className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                      >
                        Full check-in log →
                      </Link>
                    </div>

                    {props.onQuickCheckInQueryChange ? (
                      <div className="space-y-2.5">
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            aria-label="Quick member check-in search"
                            placeholder="Type member name, phone, or code (e.g. M-000001) to check in..."
                            value={props.quickCheckInQuery ?? ""}
                            onChange={(e) => {
                              setCheckInStatus(null);
                              props.onQuickCheckInQueryChange?.(e.target.value);
                            }}
                            className="min-h-11 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] pr-3 pl-9 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
                          />
                        </div>

                        {checkInStatus ? (
                          <p
                            role="status"
                            className={cn(
                              "rounded-lg border px-3 py-2 text-xs font-medium",
                              checkInStatus.ok
                                ? "border-[var(--color-success)]/35 bg-[var(--color-success)]/10 text-[var(--color-success-text)]"
                                : "border-[var(--color-warning)]/35 bg-[var(--color-warning)]/10 text-[var(--color-warning-text)]",
                            )}
                          >
                            {checkInStatus.message}
                          </p>
                        ) : null}

                        {props.quickCheckInMatches && props.quickCheckInMatches.length > 0 ? (
                          <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70">
                            {props.quickCheckInMatches.slice(0, 4).map((m) => (
                              <li
                                key={m.id}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <Link
                                    href={`/members/view?id=${m.id}`}
                                    className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                                  >
                                    {m.displayName}
                                  </Link>
                                  <p className="text-[11px] text-[var(--color-text-secondary)] tabular-nums">
                                    {m.memberCode}
                                    {m.phone ? ` · ${m.phone}` : ""} · Status:{" "}
                                    <span className="capitalize text-[var(--color-text-primary)]">
                                      {m.derivedStatus}
                                    </span>
                                  </p>
                                </div>
                                {props.onQuickCheckInSubmit ? (
                                  <button
                                    type="button"
                                    disabled={checkInBusyId === m.id}
                                    onClick={async () => {
                                      setCheckInBusyId(m.id);
                                      try {
                                        const res = await props.onQuickCheckInSubmit!(m.id, m.displayName);
                                        setCheckInStatus(res);
                                      } finally {
                                        setCheckInBusyId(null);
                                      }
                                    }}
                                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)] disabled:opacity-50"
                                  >
                                    <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>{checkInBusyId === m.id ? "Checking in..." : "Check in"}</span>
                                  </button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : (props.quickCheckInQuery ?? "").trim().length >= 2 ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">
                            No matching member found in {props.branchName}.{" "}
                            <Link
                              href="/members/new"
                              className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                            >
                              Add member →
                            </Link>
                          </p>
                        ) : (
                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <Link
                              href={
                                props.todaySchedule[0] ? `/classes/view?id=${props.todaySchedule[0].id}` : "/classes"
                              }
                              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-3 py-2.5 text-xs transition-colors hover:border-[var(--color-border-strong)]"
                            >
                              <div className="min-w-0">
                                <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">
                                  Next on schedule
                                </p>
                                <p className="truncate font-semibold text-[var(--color-text-primary)]">
                                  {props.todaySchedule[0]
                                    ? `${props.todaySchedule[0].timeLabel} · ${props.todaySchedule[0].name}`
                                    : "No classes scheduled today"}
                                </p>
                              </div>
                              <ArrowRight
                                className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                                aria-hidden="true"
                              />
                            </Link>
                            <Link
                              href={props.paymentIssuesCount > 0 ? "/billing" : "/renewals"}
                              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-3 py-2.5 text-xs transition-colors hover:border-[var(--color-border-strong)]"
                            >
                              <div className="min-w-0">
                                <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">
                                  Shift follow-ups
                                </p>
                                <p className="truncate font-semibold text-[var(--color-text-primary)] tabular-nums">
                                  {props.renewalsDueCount} renewals · {props.paymentIssuesCount} invoices open
                                </p>
                              </div>
                              <ArrowRight
                                className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                                aria-hidden="true"
                              />
                            </Link>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-t border-[var(--color-border)] pt-3 sm:grid-cols-4">
                    {[
                      { label: "Check-in desk", href: "/attendance", icon: Fingerprint },
                      { label: "Add member", href: "/members/new", icon: Plus },
                      { label: "Classes", href: "/classes", icon: Calendar },
                      ...(isOwnerOrManager
                        ? [{ label: "Staff accounts", href: "/accounts", icon: Users }]
                        : [{ label: "Renewals Queue", href: "/renewals", icon: RefreshCw }]),
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.label}
                          href={item.href}
                          className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </Card>

                <Card className="flex flex-col justify-between space-y-3 @4xl:col-span-5">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                        <CardTitle>Desk instructions</CardTitle>
                      </div>
                      <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-text-secondary)] tabular-nums">
                        {onboardingDoneCount} / {onboardingSteps.length} complete
                      </span>
                    </div>

                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-bg-subtle)]"
                      aria-hidden="true"
                    >
                      <div
                        className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-300"
                        style={{ width: `${Math.round((onboardingDoneCount / onboardingSteps.length) * 100)}%` }}
                      />
                    </div>

                    <ul className="space-y-1.5 text-xs text-[var(--color-text-secondary)]">
                      <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
                        <ClipboardCheck
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                          aria-hidden="true"
                        />
                        <span>
                          <strong className="text-[var(--color-text-primary)]">Enrollments:</strong>{" "}
                          <Link
                            href="/members/new"
                            className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                          >
                            Add member
                          </Link>{" "}
                          walks details, plan, payment and review, one step at a time; nothing saves until you confirm.
                        </span>
                      </li>
                      <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
                        <Fingerprint
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                          aria-hidden="true"
                        />
                        <span>
                          <strong className="text-[var(--color-text-primary)]">Overrides:</strong> Expired or frozen
                          check-ins require a documented reason in{" "}
                          <Link
                            href="/attendance"
                            className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                          >
                            Attendance
                          </Link>
                          .
                        </span>
                      </li>
                      {isOwnerOrManager && !demo ? (
                        <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
                          <Building2
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                            aria-hidden="true"
                          />
                          <span>
                            <strong className="text-[var(--color-text-primary)]">Multi-branch:</strong> Switch locations
                            above; manage staff access in{" "}
                            <Link
                              href="/accounts"
                              className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                            >
                              Staff Accounts
                            </Link>
                            .
                          </span>
                        </li>
                      ) : null}
                    </ul>
                  </div>

                  {onboardingDoneCount < onboardingSteps.length ? (
                    <div className="border-t border-[var(--color-border)] pt-2.5">
                      <p className="mb-1.5 text-[11px] font-medium text-[var(--color-text-secondary)]">
                        Branch setup checklist
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {onboardingSteps.map((step) => (
                          <Link
                            key={step.label}
                            href={step.href}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                              step.done
                                ? "border-[var(--color-success)]/30 bg-[var(--color-success)]/10 text-[var(--color-success-text)] line-through"
                                : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] hover:border-[var(--color-accent)]/50",
                            )}
                          >
                            {step.done ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <Circle
                                className="h-3 w-3 shrink-0 text-[var(--color-text-secondary)]"
                                aria-hidden="true"
                              />
                            )}
                            <span>{step.label}</span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 border-t border-[var(--color-border)] pt-2.5 text-xs font-medium text-[var(--color-success-text)]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Branch operational checklist complete</span>
                    </div>
                  )}
                </Card>
              </div>
            ),
            /* Row 3: Main Work Area (7 cols Revenue Performance + 5 cols Attention Center) */
            revenueAndAttention: (
              <div className="grid min-w-0 gap-6 @4xl:grid-cols-12">
                <Card className="space-y-4 @4xl:col-span-7">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>Check-in trend</CardTitle>
                      <p className="mt-0.5 tabular-nums text-xs text-[var(--color-text-secondary)]">
                        {plural(seriesTotal, "check-in")} in selected window
                        {activePoint ? ` · ${activePoint.label}: ${activePoint.val}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {TREND_RANGES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={range === r}
                          onClick={() => setRange(r)}
                          className={cn(
                            "min-h-8 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                            range === r
                              ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                              : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                          )}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    role="region"
                    aria-label="Daily check-ins chart"
                    className="relative overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-canvas)]/60 p-3"
                  >
                    {chartCoords.points.length > 0 ? (
                      <>
                        <svg
                          viewBox="0 0 640 190"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                          className="h-44 w-full"
                          onMouseLeave={() => setHoverIdx(null)}
                        >
                          <defs>
                            <linearGradient id="forgeRevFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="var(--color-chart)" stopOpacity="0.28" />
                              <stop offset="100%" stopColor="var(--color-chart)" stopOpacity="0.02" />
                            </linearGradient>
                          </defs>
                          {[48, 95, 142].map((yPos) => (
                            <line
                              key={yPos}
                              x1="12"
                              y1={yPos}
                              x2="628"
                              y2={yPos}
                              stroke="var(--color-border)"
                              strokeDasharray="3 4"
                              strokeWidth="1"
                            />
                          ))}
                          <path d={chartCoords.areaPath} fill="url(#forgeRevFill)" />
                          <path d={chartCoords.linePath} fill="none" stroke="var(--color-chart)" strokeWidth="2.25" />
                          {chartCoords.points.map((pt, idx) => (
                            <g key={pt.label}>
                              <rect
                                x={Math.max(0, pt.x - 10)}
                                y={0}
                                width={20}
                                height={190}
                                fill="transparent"
                                onMouseEnter={() => setHoverIdx(idx)}
                                onClick={() => setHoverIdx(idx)}
                              />
                              {hoverIdx === idx ? (
                                <>
                                  <line
                                    x1={pt.x}
                                    y1={14}
                                    x2={pt.x}
                                    y2={174}
                                    stroke="var(--color-border-strong)"
                                    strokeDasharray="3 3"
                                    strokeWidth="1"
                                  />
                                  <circle
                                    cx={pt.x}
                                    cy={pt.y}
                                    r="4.5"
                                    fill="var(--color-chart)"
                                    stroke="var(--color-bg-surface)"
                                    strokeWidth="2"
                                  />
                                </>
                              ) : null}
                            </g>
                          ))}
                        </svg>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--color-text-secondary)] tabular-nums">
                          <span>{chartCoords.points[0]?.label}</span>
                          <span>
                            {seriesTotal === 0
                              ? "No check-ins recorded in window"
                              : activePoint
                                ? `${activePoint.label}: ${plural(activePoint.val, "check-in")}`
                                : ""}
                          </span>
                          <span>{chartCoords.points[chartCoords.points.length - 1]?.label}</span>
                        </div>
                        {chartCoords.points.length > 1 ? (
                          <input
                            type="range"
                            aria-label="Inspect check-ins by date"
                            min={0}
                            max={chartCoords.points.length - 1}
                            value={hoverIdx ?? chartCoords.points.length - 1}
                            onChange={(e) => setHoverIdx(Number(e.target.value))}
                            onBlur={() => setHoverIdx(null)}
                            className="sr-only"
                          />
                        ) : null}
                      </>
                    ) : (
                      <p className="py-16 text-center text-xs text-[var(--color-text-secondary)]">
                        No check-ins recorded in this window yet.
                      </p>
                    )}
                  </div>
                </Card>

                <Card className="space-y-4 @4xl:col-span-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle>Attention center</CardTitle>
                      <p className="text-xs text-[var(--color-text-secondary)]">Issues requiring action</p>
                    </div>
                    <span
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums",
                        activeAttentionCount > 0
                          ? "border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]"
                          : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
                      )}
                    >
                      {activeAttentionCount > 0 ? `${activeAttentionCount} open` : "All clear"}
                    </span>
                  </div>

                  <ul className="divide-y divide-[var(--color-border)] text-sm">
                    {props.attentionItems.map((item) => (
                      <li
                        key={item.id}
                        className="flex min-w-0 items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span
                            className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", getSeverityDotClass(item.severity))}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--color-text-primary)]">{item.title}</p>
                            <p className="text-xs text-[var(--color-text-secondary)]">{item.detail}</p>
                          </div>
                        </div>
                        <Link
                          href={item.href}
                          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-semibold text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
                        >
                          <span>{item.actionLabel}</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
            ),
            /* Row 3: Today's Operations (Today's Schedule + Attendance Trend) */
            scheduleAndAttendance: (
              <div className="grid gap-6 @3xl:grid-cols-2">
                <Card className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>Today&apos;s schedule</CardTitle>
                      <p className="text-xs text-[var(--color-text-secondary)]">Classes and trainer assignments</p>
                    </div>
                    <Link
                      href="/classes"
                      className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  {props.todaySchedule.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--color-border)] p-5 text-center text-xs text-[var(--color-text-secondary)]">
                      No classes scheduled yet.{" "}
                      <Link
                        href="/classes/new"
                        className="font-semibold text-[var(--color-accent-text)] hover:underline"
                      >
                        Create a class
                      </Link>
                    </div>
                  ) : (
                    <ul className="divide-y divide-[var(--color-border)] text-sm">
                      {props.todaySchedule.map((cls) => (
                        <li key={cls.id}>
                          <Link
                            href={`/classes/view?id=${cls.id}`}
                            className="flex items-center justify-between gap-3 py-3 transition-colors hover:text-[var(--color-accent-text)]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span className="tabular-nums w-14 shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-center text-xs font-semibold text-[var(--color-text-primary)]">
                                {cls.timeLabel}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate font-medium text-[var(--color-text-primary)]">{cls.name}</p>
                                <p className="truncate text-xs text-[var(--color-text-secondary)]">
                                  {cls.trainerName ? `Trainer: ${cls.trainerName}` : "Trainer unassigned"}
                                </p>
                              </div>
                            </div>
                            <span className="tabular-nums shrink-0 text-xs font-semibold text-[var(--color-text-secondary)]">
                              {cls.bookedCount}/{cls.capacity} booked
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>Attendance trend</CardTitle>
                      <p className="text-xs text-[var(--color-text-secondary)]">Mon–Sun check-ins comparison</p>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-sm bg-[var(--color-accent)]" aria-hidden="true" />
                        <span>Current</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-sm bg-[var(--color-border-strong)]" aria-hidden="true" />
                        <span>Previous</span>
                      </span>
                    </div>
                  </div>

                  <div
                    className="relative grid grid-cols-7 items-end gap-2 pt-3"
                    role="img"
                    aria-label="Weekly attendance bar chart"
                  >
                    <div
                      className="pointer-events-none absolute inset-x-0 top-7 bottom-6 flex flex-col justify-between"
                      aria-hidden="true"
                    >
                      <div className="border-t border-dashed border-[var(--color-border)]/60" />
                      <div className="border-t border-dashed border-[var(--color-border)]/60" />
                      <div className="border-t border-dashed border-[var(--color-border)]/60" />
                    </div>
                    {props.weeklyAttendance.map((day) => {
                      const curPct = Math.round((day.current / maxWeeklyAttendance) * 100);
                      const prevPct = Math.round((day.previous / maxWeeklyAttendance) * 100);
                      return (
                        <div key={day.dayLabel} className="flex flex-col items-center gap-1.5">
                          <span className="tabular-nums text-[10px] font-semibold text-[var(--color-text-secondary)]">
                            {day.current}
                          </span>
                          <div className="flex h-32 w-full items-end justify-center gap-1 border-b border-[var(--color-border)] pb-0.5">
                            <div
                              title={`${day.dayLabel} previous: ${day.previous}`}
                              className="w-2.5 rounded-t bg-[var(--color-border-strong)]"
                              style={{
                                height: day.previous > 0 ? `${Math.max(8, prevPct)}%` : "2px",
                                opacity: day.previous > 0 ? 1 : 0.35,
                              }}
                            />
                            <div
                              title={`${day.dayLabel} current: ${day.current}`}
                              className="w-2.5 rounded-t bg-[var(--color-chart)]"
                              style={{
                                height: day.current > 0 ? `${Math.max(8, curPct)}%` : "2px",
                                opacity: day.current > 0 ? 1 : 0.35,
                              }}
                            />
                          </div>
                          <span className="text-xs font-medium text-[var(--color-text-secondary)]">{day.dayLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              </div>
            ),
            /* Row 4: Quick Actions Strip */
            quickActions: (
              <section aria-label="Quick actions">
                <div className="glass-panel flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--color-border)] px-4 py-3">
                  <span className="pr-1 text-xs font-semibold text-[var(--color-text-secondary)]">Quick actions</span>
                  {activeQuickActions.length === 0 ? (
                    <span className="text-xs text-[var(--color-text-secondary)]">No quick actions enabled.</span>
                  ) : (
                    activeQuickActions.map((act) => {
                      const Icon = quickActionIconMap.get(act.href) ?? Plus;
                      return (
                        <Link
                          key={act.href}
                          href={act.href}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
                        >
                          <Icon className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                          <span>{act.label}</span>
                        </Link>
                      );
                    })
                  )}
                </div>
              </section>
            ),
            /* Row 5: Live Activity Feed */
            activity: (
              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Live activity feed</CardTitle>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Recent operational events across the gym
                    </p>
                  </div>
                  <Activity className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                </div>

                {props.activityFeed.length === 0 ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">No recent events recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-[var(--color-border)] text-sm">
                    {props.activityFeed.map((ev) => (
                      <li key={ev.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="tabular-nums w-10 shrink-0 font-mono text-xs text-[var(--color-text-secondary)]">
                            {ev.timeAgo}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[var(--color-text-primary)]">{ev.title}</p>
                            <p className="truncate text-xs text-[var(--color-text-secondary)]">{ev.detail}</p>
                          </div>
                        </div>
                        {ev.href ? (
                          <Link
                            href={ev.href}
                            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
                          >
                            <span>Open</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ),
            /* Row 6: Forecasts & Insights */
            forecastAndInsights: (
              <div className="grid gap-6 @3xl:grid-cols-2">
                <Card className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>Membership growth forecast</CardTitle>
                      <p className="text-xs text-[var(--color-text-secondary)]">30-day renewal and retention outlook</p>
                    </div>
                    <RefreshCw className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  </div>
                  <div className="grid gap-3 @xl:grid-cols-3">
                    <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
                      <p className="text-xs text-[var(--color-text-secondary)]">Renewals (30d)</p>
                      <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-text-primary)]">
                        {props.forecastRenewalsCount}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Scheduled window</p>
                    </div>
                    <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
                      <p className="text-xs text-[var(--color-text-secondary)]">Churn risk</p>
                      <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-warning-text)]">
                        {props.forecastChurnLabel}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Expiring or unpaid</p>
                    </div>
                    <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {props.forecastProjectionTitle ?? "Open balance"}
                      </p>
                      <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-success-text)]">
                        {props.forecastProjectedMinor !== null
                          ? formatMoneyMinor(props.forecastProjectedMinor, props.currency)
                          : "See Renewals"}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                        {props.forecastProjectionSubtitle ?? "Pending invoices"}
                      </p>
                    </div>
                  </div>
                </Card>

                <Card className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>Business insights</CardTitle>
                      <p className="text-xs text-[var(--color-text-secondary)]">Operational signals from Forge</p>
                    </div>
                    <Sparkles className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  </div>
                  <ul className="space-y-2.5 text-sm">
                    {props.insightsObservations.map((obs) => (
                      <li
                        key={obs.title}
                        className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 px-3.5 py-2.5"
                      >
                        <p className="font-medium text-[var(--color-text-primary)]">{obs.title}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">{obs.detail}</p>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
            ),
          };

          const visibleOrder = prefs.dashboard.sectionOrder.filter(
            (id) => !prefs.dashboard.hiddenSections.includes(id) && (id !== "forecastAndInsights" || isOwnerOrManager),
          );

          return visibleOrder.length === 0 ? (
            <Card className="py-8 text-center text-sm text-[var(--color-text-secondary)]">
              All gym desk sections are hidden. Click <strong>Customize desk</strong> above to show sections again.
            </Card>
          ) : (
            <>
              {visibleOrder.map((id) => (
                <React.Fragment key={id}>{sectionNodes[id]}</React.Fragment>
              ))}
            </>
          );
        })()
      )}

      {props.error ? (
        <p
          role="alert"
          className="rounded-2xl border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-4 text-sm text-[var(--color-danger-text)]"
        >
          {props.error}
        </p>
      ) : null}

      <Dialog.Root open={customizeOpen} onOpenChange={setCustomizeOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[min(94vw,36rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-3">
              <div>
                <Dialog.Title className="font-display text-base font-bold text-[var(--color-text-primary)]">
                  Customize Gym Desk
                </Dialog.Title>
                <Dialog.Description className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Show, hide, and reorder dashboard sections and Quick Action shortcuts.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close Gym Desk customizer"
                  className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>

            <div className="mt-4 max-h-[65vh] space-y-5 overflow-y-auto pr-1">
              <DeskLayoutControls
                idPrefix="modal-desk"
                onStatusMessage={(msg) => {
                  setDeskSavedErr(null);
                  setDeskSavedMsg(msg);
                }}
              />

              {deskSavedMsg ? (
                <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                  {deskSavedMsg}
                </p>
              ) : null}
              {deskSavedErr ? (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {deskSavedErr}
                </p>
              ) : null}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
              <button
                type="button"
                onClick={() => {
                  setDeskSavedMsg(null);
                  setDeskSavedErr(null);
                  const base = branchDefaults?.dashboard ?? {
                    sectionOrder: ALL_DASHBOARD_SECTIONS.map((s) => s.id),
                    hiddenSections: [],
                    hiddenKpis: [],
                    quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
                  };
                  updatePrefs((prev) => ({ ...prev, dashboard: base }));
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset layout</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/settings/desk"
                  onClick={() => setCustomizeOpen(false)}
                  className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)]"
                >
                  All settings →
                </Link>
                {!demo && user?.role === "owner" ? (
                  <Button
                    type="button"
                    variant="secondary"
                    loading={savingBranchDefaults}
                    onClick={async () => {
                      setDeskSavedMsg(null);
                      setDeskSavedErr(null);
                      try {
                        await saveAsBranchDefaults();
                        setDeskSavedMsg("Desk layout saved as default for all branch staff.");
                      } catch (err) {
                        setDeskSavedErr(err instanceof Error ? err.message : "Failed to save branch default.");
                      }
                    }}
                  >
                    Save for branch
                  </Button>
                ) : null}
                <Dialog.Close asChild>
                  <Button type="button">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Done</span>
                  </Button>
                </Dialog.Close>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
