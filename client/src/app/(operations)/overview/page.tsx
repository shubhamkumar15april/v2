"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CommandCenterView,
  type ActivityFeedItem,
  type AttentionItem,
  type RevenuePoint,
  type ScheduleItem,
  type WeeklyAttendanceDay,
} from "@/components/dashboard/command-center";
import { useDemoStore } from "@/demo/demo-store";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { diffDaysIso, formatMoneyMinor } from "@/lib/format";

interface OverviewApiResponse {
  branchId?: string;
  branchName: string;
  gymDay: string;
  currency: string;
  checkInsToday: number;
  distinctCheckInsToday?: number;
  activeMembers: number;
  frozenMembers?: number;
  classesToday: number;
  unassignedClassesTodayCount?: number;
  outstandingMinor: number;
  openInvoicesCount?: number;
  renewalsDueCount?: number;
  plansCount?: number;
  overdueMaintenanceCount?: number;
  followUpsDueTodayCount?: number;
  totalBranches?: number;
}

interface InsightsSummaryApiResponse {
  currency: string;
  netCashCollectedMinor: number;
  grossPaymentsMinor: number;
  refundsMinor: number;
  checkInsCount: number;
  attendanceSeries: { day: string; count: number }[];
}

interface RenewalMemberItem {
  id: string;
  displayName: string;
}

interface OpenInvoiceItem {
  id: string;
  number: string;
  dueDate: string;
  outstandingMinor: number;
}

interface ClassApiItem {
  id: string;
  name: string;
  startsAt: string;
  bookedCount: number;
  capacity: number;
  trainerId?: string | null;
  trainerName?: string | null;
  status: string;
}

interface AuditApiItem {
  id: string;
  action: string;
  entityType: string;
  occurredAt: string;
}

interface OverviewWorkspaceResponse {
  overview: OverviewApiResponse;
  insights: InsightsSummaryApiResponse | null;
  renewals: { items: RenewalMemberItem[] } | null;
  openInvoices: { items: OpenInvoiceItem[] } | null;
  classes: { items: ClassApiItem[] } | null;
  plans: { items: { id: string }[] } | null;
  audit: { items: AuditApiItem[] } | null;
  unavailable: string[];
}

const overviewFeedLabels: Record<string, string> = { insights: "revenue", openInvoices: "invoices" };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatRelativeMinutes(iso: string, nowMs: number | null): string {
  if (nowMs === null) return iso.slice(11, 16);
  const diffMs = Math.max(0, nowMs - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function formatUtcTimestamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function useHydratedNowMs(): number | null {
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return nowMs;
}

function buildWeeklyAttendance(series: { day: string; count: number }[]): WeeklyAttendanceDay[] {
  const cur = [0, 0, 0, 0, 0, 0, 0];
  const prev = [0, 0, 0, 0, 0, 0, 0];
  const ordered = [...series].sort((a, b) => a.day.localeCompare(b.day));
  const recent = ordered.slice(-14);
  const split = Math.max(0, recent.length - 7);
  recent.forEach((pt, idx) => {
    const d = new Date(`${pt.day}T00:00:00Z`);
    const weekday = (d.getUTCDay() + 6) % 7;
    if (idx >= split) {
      cur[weekday] = (cur[weekday] ?? 0) + pt.count;
    } else {
      prev[weekday] = (prev[weekday] ?? 0) + pt.count;
    }
  });
  return WEEKDAYS.map((dayLabel, i) => ({
    dayLabel,
    current: cur[i] ?? 0,
    previous: prev[i] ?? 0,
  }));
}

function ServerOverviewView() {
  const { authenticated, user, branchId, branches, apiFetch } = useSession();
  const isOwnerOrManager = user?.role === "owner" || user?.role === "manager";
  const [overview, setOverview] = useState<OverviewApiResponse | null>(null);
  const [insights, setInsights] = useState<InsightsSummaryApiResponse | null>(null);
  const [renewals, setRenewals] = useState<RenewalMemberItem[]>([]);
  const [openInvoices, setOpenInvoices] = useState<OpenInvoiceItem[]>([]);
  const [classes, setClasses] = useState<ClassApiItem[]>([]);
  const [plansCount, setPlansCount] = useState<number>(0);
  const [auditItems, setAuditItems] = useState<AuditApiItem[]>([]);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickMatches, setQuickMatches] = useState<{
    id: string;
    memberCode: string;
    displayName: string;
    phone?: string | null;
    derivedStatus: string;
  }[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const nowMs = useHydratedNowMs();
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [quickQueryError, setQuickQueryError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;

    // One request for the whole screen (GET /overview/workspace): one auth check and one DB connection
    // instead of seven. Feeds the role may not read come back null; failed optional feeds are listed.
    apiFetch<OverviewWorkspaceResponse>("/api/v1/overview/workspace")
      .then(({ data }) => {
        if (!active) return;
        const failedFeeds = data.unavailable.map((key) => overviewFeedLabels[key] ?? key);
        setOverview(data.overview);
        setInsights(data.insights);
        setRenewals(data.renewals?.items ?? []);
        setOpenInvoices((data.openInvoices?.items ?? []).filter((i) => i.outstandingMinor > 0));
        setClasses((data.classes?.items ?? []).filter((c) => c.status !== "cancelled"));
        setPlansCount(data.plans?.items.length ?? 0);
        setAuditItems(data.audit?.items ?? []);
        setError(null);
        setPartialWarning(
          failedFeeds.length > 0
            ? `Some live desk feeds (${failedFeeds.join(", ")}) could not refresh cleanly.`
            : null,
        );
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiProblemError ? err.message : "Failed to load overview.");
          setPartialWarning(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, isOwnerOrManager, reloadTick, user?.role]);

  const normalizedQuickQuery = quickQuery.trim();

  useEffect(() => {
    if (!authenticated || normalizedQuickQuery.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void apiFetch<{
        items: {
          id: string;
          memberCode: string;
          displayName?: string;
          firstName?: string;
          lastName?: string;
          phone?: string | null;
          accessStatus?: string;
          derivedStatus?: string;
        }[];
      }>(`/api/v1/members?q=${encodeURIComponent(normalizedQuickQuery)}&limit=5`)
        .then(({ data }) => {
          if (!active) return;
          setQuickQueryError(null);
          setQuickMatches(
            data.items.map((m) => ({
              id: m.id,
              memberCode: m.memberCode,
              displayName: (m.displayName ?? `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim()) || m.memberCode,
              phone: m.phone ?? null,
              derivedStatus: m.accessStatus ?? m.derivedStatus ?? "none",
            })),
          );
        })
        .catch((err) => {
          if (!active) return;
          setQuickQueryError(err instanceof ApiProblemError ? err.message : "Unable to search members right now.");
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [apiFetch, authenticated, branchId, normalizedQuickQuery]);

  const handleQuickCheckInSubmit = async (memberId: string, displayName: string) => {
    try {
      await apiFetch("/api/v1/check-ins", {
        method: "POST",
        body: { memberId, overrideReason: null },
      });
      setReloadTick((t) => t + 1);
      return { ok: true, message: `${displayName} checked in successfully.` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof ApiProblemError
          ? err.message
          : "Unable to check in right now. Open Attendance Desk to verify status or override.",
      };
    }
  };

  const currency = overview?.currency ?? insights?.currency ?? "INR";
  const activeMembers = overview?.activeMembers ?? 0;
  const checkInsToday = overview?.checkInsToday ?? 0;
  const outstandingMinor = overview?.outstandingMinor ?? 0;
  const monthlyRevenueMinor = insights?.netCashCollectedMinor ?? 0;
  const followUpsDue = overview?.followUpsDueTodayCount ?? 0;
  const overdueMaintenance = overview?.overdueMaintenanceCount ?? 0;

  const revenueSeries: RevenuePoint[] = useMemo(() => {
    const series = insights?.attendanceSeries ?? [];
    if (series.length === 0) return [];
    const avgPerCheckIn =
      insights && insights.checkInsCount > 0
        ? Math.round(insights.netCashCollectedMinor / insights.checkInsCount)
        : 0;
    return series.map((pt) => {
      const est = pt.count * avgPerCheckIn;
      return {
        label: pt.day.slice(5),
        revenueMinor: est,
        membershipSalesMinor: Math.round(est * 0.65),
        renewalsMinor: Math.round(est * 0.25),
        personalTrainingMinor: Math.round(est * 0.1),
      };
    });
  }, [insights]);

  const weeklyAttendance = useMemo(
    () => buildWeeklyAttendance(insights?.attendanceSeries ?? []),
    [insights],
  );

  const unassignedClasses = classes.filter((c) => !c.trainerId && !c.trainerName);
  const openInvoicesTotal = overview?.openInvoicesCount ?? openInvoices.length;
  const renewalsTotal = overview?.renewalsDueCount ?? renewals.length;
  const effectivePlansCount = overview?.plansCount ?? plansCount;
  const attentionItems: AttentionItem[] = [
    ...(openInvoicesTotal > 0 || outstandingMinor > 0
      ? [
          {
            id: "att-invoices",
            severity: "critical" as const,
            title: `${openInvoicesTotal} unpaid invoice${openInvoicesTotal === 1 ? "" : "s"}`,
            detail: `${formatMoneyMinor(outstandingMinor, currency)} outstanding`,
            actionLabel: "Review",
            href: "/billing",
          },
        ]
      : []),
    ...(renewalsTotal > 0
      ? [
          {
            id: "att-renewals",
            severity: "warning" as const,
            title: `${renewalsTotal} membership${renewalsTotal === 1 ? "" : "s"} expiring`,
            detail: renewals.length > 0 ? renewals.map((r) => r.displayName).slice(0, 2).join(", ") : "Follow up with due members",
            actionLabel: "Renew",
            href: "/renewals",
          },
        ]
      : []),
    ...(unassignedClasses.length > 0
      ? [
          {
            id: "att-trainer",
            severity: "info" as const,
            title: `Trainer missing for ${unassignedClasses[0]!.name}`,
            detail: `${unassignedClasses.length} class${unassignedClasses.length === 1 ? "" : "es"} need assignment`,
            actionLabel: "Assign",
            href: `/classes/${unassignedClasses[0]!.id}`,
          },
        ]
      : []),
    {
      id: "att-leads",
      severity: followUpsDue > 0 ? ("warning" as const) : ("info" as const),
      title: "Lead follow-ups due today",
      detail: `${followUpsDue} trial prospect${followUpsDue === 1 ? "" : "s"} to contact`,
      actionLabel: "Open",
      href: "/leads",
    },
    ...(isOwnerOrManager
      ? [
          {
            id: "att-maint",
            severity: overdueMaintenance > 0 ? ("critical" as const) : ("success" as const),
            title: "Overdue equipment maintenance",
            detail: `${overdueMaintenance} overdue asset task${overdueMaintenance === 1 ? "" : "s"}`,
            actionLabel: "Inspect",
            href: "/assets",
          },
        ]
      : []),
  ];

  const todaySchedule: ScheduleItem[] = classes.slice(0, 4).map((c) => ({
    id: c.id,
    timeLabel:
      nowMs !== null && !Number.isNaN(Date.parse(c.startsAt))
        ? new Date(c.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
        : c.startsAt.slice(11, 16) || "07:00",
    name: c.name,
    bookedCount: c.bookedCount,
    capacity: c.capacity,
    trainerName: c.trainerName ?? null,
  }));

  const formatAuditLabel = (raw: string) =>
    raw
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());

  const activityFeed: ActivityFeedItem[] = auditItems.map((a) => ({
    id: a.id,
    timeAgo: formatRelativeMinutes(a.occurredAt, nowMs),
    title: `${formatAuditLabel(a.action)} · ${formatAuditLabel(a.entityType)}`,
    detail: formatUtcTimestamp(a.occurredAt),
    href: "/audit",
  }));

  const bestClass = classes.reduce<ClassApiItem | null>(
    (best, c) => (!best || c.bookedCount > best.bookedCount ? c : best),
    null,
  );

  const isFreshWorkspace =
    !loading &&
    overview !== null &&
    activeMembers === 0 &&
    classes.length === 0 &&
    monthlyRevenueMinor === 0 &&
    checkInsToday === 0;

  return (
    <CommandCenterView
      ownerName={user?.displayName ?? "Owner"}
      branchName={overview?.branchName ?? "Forge Flagship"}
      totalBranches={overview?.totalBranches ?? branches.length}
      dateLabel={overview?.gymDay ?? "Today"}
      currency={currency}
      activeMembers={activeMembers}
      activeMembersTrendLabel={activeMembers > 0 ? "Active" : "0%"}
      activeMembersTrendPositive={activeMembers > 0 ? true : null}
      activeMembersContext="Active & grace memberships"
      checkInsToday={checkInsToday}
      attendanceTrendLabel={checkInsToday > 0 ? "Live" : "0"}
      attendanceTrendPositive={checkInsToday > 0 ? true : null}
      attendanceContext={overview ? `Gym day ${overview.gymDay}` : "Today's check-ins"}
      monthlyRevenueMinor={monthlyRevenueMinor}
      revenueTrendLabel="30d"
      revenueTrendPositive={monthlyRevenueMinor > 0 ? true : null}
      revenueContext="Net cash collected (30d)"
      outstandingMinor={outstandingMinor}
      outstandingTrendLabel={`${openInvoicesTotal} open`}
      outstandingTrendPositive={outstandingMinor === 0 ? true : false}
      outstandingContext="Pending member invoices"
      renewalsDueCount={renewalsTotal}
      paymentIssuesCount={openInvoicesTotal}
      revenueSeries={revenueSeries}
      attentionItems={attentionItems}
      todaySchedule={todaySchedule}
      weeklyAttendance={weeklyAttendance}
      activityFeed={activityFeed}
      forecastRenewalsCount={renewalsTotal}
      forecastProjectedMinor={outstandingMinor}
      forecastProjectionTitle="Open balance"
      forecastProjectionSubtitle="Pending invoices"
      forecastChurnLabel={`${openInvoicesTotal + renewalsTotal} at risk`}
      insightsObservations={[
        {
          title: bestClass
            ? `Top booked class: ${bestClass.name}`
            : "Class utilization tracking ready",
          detail: bestClass
            ? `${bestClass.bookedCount} of ${bestClass.capacity} spots booked.`
            : "Schedule your first group session to track fill rates.",
          tone: "positive",
        },
        {
          title:
            openInvoicesTotal > 0
              ? `${openInvoicesTotal} unpaid invoice${openInvoicesTotal === 1 ? "" : "s"} need follow-up`
              : "All issued invoices settled",
          detail:
            openInvoicesTotal > 0
              ? `${formatMoneyMinor(outstandingMinor, currency)} waiting collection.`
              : "Zero overdue balances recorded.",
          tone: openInvoicesTotal > 0 ? "warning" : "positive",
        },
      ]}
      isFreshWorkspace={isFreshWorkspace}
      onboarding={{
        hasMember: activeMembers > 0,
        hasPlan: effectivePlansCount > 0,
        hasClass: classes.length > 0,
        hasPaymentConfig: monthlyRevenueMinor > 0 || openInvoicesTotal > 0,
        hasCheckIn: checkInsToday > 0,
      }}
      quickCheckInQuery={quickQuery}
      onQuickCheckInQueryChange={(val) => {
        setQuickQuery(val);
        if (val.trim().length < 2) {
          setQuickMatches([]);
          setQuickQueryError(null);
        }
      }}
      quickCheckInMatches={normalizedQuickQuery.length >= 2 ? quickMatches : []}
      onQuickCheckInSubmit={handleQuickCheckInSubmit}
      error={error ?? quickQueryError ?? partialWarning}
      loading={loading}
    />
  );
}

function DemoOverviewView() {
  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor, checkInMember } = useDemoStore();
  const [quickQuery, setQuickQuery] = useState("");
  const nowMs = useHydratedNowMs();
  const today = state.todayGymDay;

  const activeMembers = state.members.filter((m) => getDerivedMemberStatus(m.id) === "active").length;
  const checkInsToday = state.attendance.filter((a) => a.gymDay === today).length;
  const openInvoices = state.invoices.filter(
    (inv) => inv.status !== "void" && getInvoiceOutstandingMinor(inv.id) > 0,
  );
  const totalOutstandingMinor = openInvoices.reduce(
    (sum, inv) => sum + getInvoiceOutstandingMinor(inv.id),
    0,
  );
  const monthlyRevenueMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) -
    state.refunds.reduce((s, r) => s + r.amountMinor, 0);

  const renewalsDue = state.memberships.filter((enr) => {
    if (enr.status === "cancelled" || enr.status === "expired") return false;
    const daysLeft = diffDaysIso(today, enr.endDate);
    return daysLeft >= 0 && daysLeft <= 14;
  });

  const upcomingClasses = state.classes.filter((c) => c.status !== "cancelled");

  const revenueSeries: RevenuePoint[] = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const p of state.payments) {
      const day = p.receivedAt.slice(5, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + p.amountMinor);
    }
    return Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, total]) => ({
        label,
        revenueMinor: total,
        membershipSalesMinor: Math.round(total * 0.65),
        renewalsMinor: Math.round(total * 0.25),
        personalTrainingMinor: Math.round(total * 0.1),
      }));
  }, [state.payments]);

  const weeklyAttendance: WeeklyAttendanceDay[] = useMemo(() => {
    const dayCounts = new Map<string, number>();
    for (const a of state.attendance) {
      dayCounts.set(a.gymDay, (dayCounts.get(a.gymDay) ?? 0) + 1);
    }
    return buildWeeklyAttendance(
      Array.from(dayCounts.entries()).map(([day, count]) => ({ day, count })),
    );
  }, [state.attendance]);

  const trainerById = new Map(state.trainers.map((t) => [t.id, t.name]));

  const attentionItems: AttentionItem[] = [
    {
      id: "demo-inv",
      severity: openInvoices.length > 0 ? "critical" : "success",
      title: `${openInvoices.length} unpaid invoice${openInvoices.length === 1 ? "" : "s"}`,
      detail: `${formatMoneyMinor(totalOutstandingMinor, state.branch.currency)} outstanding`,
      actionLabel: "Review",
      href: "/billing",
    },
    {
      id: "demo-ren",
      severity: renewalsDue.length > 0 ? "warning" : "success",
      title: `${renewalsDue.length} membership${renewalsDue.length === 1 ? "" : "s"} expiring`,
      detail: "Next 14 days",
      actionLabel: "Renew",
      href: "/renewals",
    },
  ];

  const todaySchedule: ScheduleItem[] = upcomingClasses.slice(0, 4).map((cls) => ({
    id: cls.id,
    timeLabel: cls.startsAt.slice(11, 16),
    name: cls.name,
    bookedCount: state.bookings.filter((b) => b.classId === cls.id && b.status === "booked").length,
    capacity: cls.capacity,
    trainerName: cls.trainerId ? trainerById.get(cls.trainerId) ?? null : null,
  }));

  const activityFeed: ActivityFeedItem[] = [
    ...state.attendance.slice(0, 3).map((a) => {
      const m = state.members.find((mem) => mem.id === a.memberId);
      const memberName = m ? `${m.firstName} ${m.lastName}`.trim() : "Member";
      return {
        id: a.id,
        timeAgo: formatRelativeMinutes(a.checkedInAt, nowMs),
        title: `${memberName} checked in`,
        detail: `Gym day ${a.gymDay}`,
        href: m ? `/members/${m.id}` : "/attendance",
      };
    }),
    ...state.payments.slice(0, 3).map((p) => ({
      id: p.id,
      timeAgo: formatRelativeMinutes(p.receivedAt, nowMs),
      title: `${formatMoneyMinor(p.amountMinor, state.branch.currency)} payment received`,
      detail: `Method: ${p.method}`,
      href: "/billing",
    })),
  ];

  const demoQuickMatches = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return state.members
      .filter((m) =>
        `${m.firstName} ${m.lastName} ${m.memberCode} ${m.phone ?? ""}`.toLowerCase().includes(q),
      )
      .slice(0, 5)
      .map((m) => ({
        id: m.id,
        memberCode: m.memberCode,
        displayName: `${m.firstName} ${m.lastName}`.trim(),
        phone: m.phone,
        derivedStatus: getDerivedMemberStatus(m.id),
      }));
  }, [getDerivedMemberStatus, quickQuery, state.members]);

  return (
    <CommandCenterView
      ownerName="Owner"
      branchName={state.branch.name}
      totalBranches={1}
      dateLabel={today}
      currency={state.branch.currency}
      activeMembers={activeMembers}
      activeMembersTrendLabel="Active"
      activeMembersTrendPositive={true}
      activeMembersContext={`${state.members.length} total members in directory`}
      checkInsToday={checkInsToday}
      attendanceTrendLabel="Today"
      attendanceTrendPositive={checkInsToday > 0 ? true : null}
      attendanceContext={`Gym day ${today}`}
      monthlyRevenueMinor={monthlyRevenueMinor}
      revenueTrendLabel="Collected"
      revenueTrendPositive={true}
      revenueContext="Payments net of refunds"
      outstandingMinor={totalOutstandingMinor}
      outstandingTrendLabel={`${openInvoices.length} open`}
      outstandingTrendPositive={openInvoices.length === 0 ? true : false}
      outstandingContext="Pending member invoices"
      renewalsDueCount={renewalsDue.length}
      paymentIssuesCount={openInvoices.length}
      revenueSeries={revenueSeries}
      attentionItems={attentionItems}
      todaySchedule={todaySchedule}
      weeklyAttendance={weeklyAttendance}
      activityFeed={activityFeed}
      forecastRenewalsCount={renewalsDue.length}
      forecastProjectedMinor={renewalsDue.reduce((sum, enr) => sum + enr.priceMinor, 0)}
      forecastProjectionTitle="Renewal value"
      forecastProjectionSubtitle="Expiring plan total"
      forecastChurnLabel={`${renewalsDue.length + openInvoices.length} to contact`}
      insightsObservations={[
        {
          title: `${upcomingClasses[0]?.name ?? "Morning classes"} leading today's bookings`,
          detail: "Track live fill rates and trainer coverage from Today's Schedule.",
          tone: "positive",
        },
        {
          title: `${openInvoices.length} open invoice${openInvoices.length === 1 ? "" : "s"} pending`,
          detail: `${formatMoneyMinor(totalOutstandingMinor, state.branch.currency)} ready to collect in Billing.`,
          tone: openInvoices.length > 0 ? "warning" : "positive",
        },
      ]}
      isFreshWorkspace={false}
      onboarding={{
        hasMember: state.members.length > 0,
        hasPlan: state.plans.length > 0,
        hasClass: state.classes.length > 0,
        hasPaymentConfig: true,
        hasCheckIn: state.attendance.length > 0,
      }}
      quickCheckInQuery={quickQuery}
      onQuickCheckInQueryChange={setQuickQuery}
      quickCheckInMatches={demoQuickMatches}
      onQuickCheckInSubmit={async (memberId, displayName) => {
        const res = checkInMember(memberId);
        return res.ok
          ? { ok: true, message: `${displayName} checked in successfully.` }
          : { ok: false, message: res.error ?? "Check-in blocked. Open Attendance Desk for override." };
      }}
    />
  );
}

export default function OverviewPage() {
  return isDemoMode() ? <DemoOverviewView /> : <ServerOverviewView />;
}
