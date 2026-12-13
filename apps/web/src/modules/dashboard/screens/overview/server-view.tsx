"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CommandCenterView,
  type ActivityFeedItem,
  type AttentionItem,
  type RevenuePoint,
  type ScheduleItem,
} from "../../components/command-center";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatMoneyMinor } from "@/shared/lib/format";
import { formatRelativeMinutes, useHydratedNowMs, buildWeeklyAttendance } from "./shared";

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


function formatUtcTimestamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}


export function ServerOverviewView() {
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
