"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CommandCenterView,
  type ActivityFeedItem,
  type CheckInPoint,
  type ScheduleItem,
} from "../../components/command-center";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatTime, formatDateTime } from "@/shared/lib/format";
import { checkInMember } from "@/modules/classes";
import { listMembers } from "@/modules/members";
import type { AttentionLine } from "@/shared/api/attention";
import { getOverviewWorkspace } from "../../api/overview-workspace";
import { formatRelativeMinutes, useHydratedNowMs, buildWeeklyAttendance } from "./shared";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";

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
  classes: { items: ClassApiItem[] } | null;
  audit: { items: AuditApiItem[] } | null;
  unavailable: string[];
}

const overviewFeedLabels: Record<string, string> = { insights: "revenue" };

export function ServerOverviewView() {
  const { authenticated, user, branchId, branches, apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const isOwnerOrManager = user?.role === "owner" || user?.role === "manager";
  const [overview, setOverview] = useState<OverviewApiResponse | null>(null);
  const [insights, setInsights] = useState<InsightsSummaryApiResponse | null>(null);
  const [renewals, setRenewals] = useState<RenewalMemberItem[]>([]);
  const [classes, setClasses] = useState<ClassApiItem[]>([]);
  const [auditItems, setAuditItems] = useState<AuditApiItem[]>([]);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickMatches, setQuickMatches] = useState<
    {
      id: string;
      memberCode: string;
      displayName: string;
      phone?: string | null;
      derivedStatus: string;
    }[]
  >([]);
  const [reloadTick, setReloadTick] = useState(0);
  const nowMs = useHydratedNowMs();
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [quickQueryError, setQuickQueryError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;

    // One request for the whole screen, and none when the app has just opened here: the app start brought it.
    // Feeds the role may not read come back null; failed optional feeds are listed.
    getOverviewWorkspace(apiFetch)
      .then((workspace) => {
        const data = workspace as OverviewWorkspaceResponse;
        if (!active) return;
        const failedFeeds = data.unavailable.map((key) => overviewFeedLabels[key] ?? key);
        setOverview(data.overview);
        setInsights(data.insights);
        setRenewals(data.renewals?.items ?? []);
        setClasses((data.classes?.items ?? []).filter((c) => c.status !== "cancelled"));
        setAuditItems(data.audit?.items ?? []);
        setError(null);
        setPartialWarning(
          failedFeeds.length > 0 ? `Some live desk feeds (${failedFeeds.join(", ")}) could not refresh cleanly.` : null,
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
      void listMembers(apiFetch, { q: normalizedQuickQuery, limit: 5 })
        .then((data) => {
          if (!active) return;
          setQuickQueryError(null);
          setQuickMatches(
            data.items.map((m) => ({
              id: m.id,
              memberCode: m.memberCode,
              displayName: m.displayName || m.memberCode,
              phone: m.phone ?? null,
              derivedStatus: m.accessStatus || "none",
            })),
          );
        })
        .catch((err) => {
          if (!active) return;
          setQuickQueryError(err instanceof ApiProblemError ? err.message : "Unable to search members right now.");
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [apiFetch, authenticated, branchId, normalizedQuickQuery]);

  const handleQuickCheckInSubmit = async (memberId: string, displayName: string) => {
    try {
      await checkInMember(apiFetch, memberId);
      setReloadTick((t) => t + 1);
      return { ok: true, message: `${displayName} checked in successfully.` };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof ApiProblemError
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

  const checkInSeries: CheckInPoint[] = useMemo(
    () => (insights?.attendanceSeries ?? []).map((point) => ({ day: point.day, count: point.count })),
    [insights],
  );

  const weeklyAttendance = useMemo(() => buildWeeklyAttendance(insights?.attendanceSeries ?? []), [insights]);

  const unassignedClasses = classes.filter((c) => !c.trainerId && !c.trainerName);
  const openInvoicesTotal = overview?.openInvoicesCount ?? 0;
  const renewalsTotal = overview?.renewalsDueCount ?? renewals.length;
  const effectivePlansCount = overview?.plansCount ?? 0;
  const deskAttention: AttentionLine[] =
    unassignedClasses.length > 0
      ? [
          {
            id: "trainer",
            tone: "info",
            title: `Trainer missing for ${unassignedClasses[0]!.name}`,
            detail: `${unassignedClasses.length} class${unassignedClasses.length === 1 ? "" : "es"} need assignment`,
            actionLabel: "Assign",
            href: `/classes/view?id=${unassignedClasses[0]!.id}`,
          },
        ]
      : [];

  const todaySchedule: ScheduleItem[] = classes.slice(0, 4).map((c) => ({
    id: c.id,
    timeLabel: formatTime(c.startsAt, timeZone),
    name: c.name,
    bookedCount: c.bookedCount,
    capacity: c.capacity,
    trainerName: c.trainerName ?? null,
  }));

  const formatAuditLabel = (raw: string) => raw.replace(/[._-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());

  // Who looked at health data belongs in the audit log; here it would push out what happened in the gym.
  const activity = auditItems.filter((a) => a.entityType !== "health_record").slice(0, 6);
  const activityFeed: ActivityFeedItem[] = activity.map((a) => ({
    id: a.id,
    timeAgo: formatRelativeMinutes(a.occurredAt, nowMs),
    title: `${formatAuditLabel(a.action)} · ${formatAuditLabel(a.entityType)}`,
    detail: formatDateTime(a.occurredAt, timeZone),
    href: "/audit",
  }));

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
      activeMembersContext="Active & grace memberships"
      checkInsToday={checkInsToday}
      attendanceContext={overview ? `Today, ${formatDate(overview.gymDay)}` : "Today's check-ins"}
      monthlyRevenueMinor={monthlyRevenueMinor}
      revenueLabel="Net collections (30d)"
      outstandingMinor={outstandingMinor}
      renewalsDueCount={renewalsTotal}
      paymentIssuesCount={openInvoicesTotal}
      checkInSeries={checkInSeries}
      desk={
        overview && {
          currency,
          openInvoices: openInvoicesTotal,
          outstandingMinor,
          renewalsDue: renewalsTotal,
          followUpsDue: overview.followUpsDueTodayCount ?? 0,
          overdueMaintenance: overview.overdueMaintenanceCount ?? 0,
        }
      }
      deskAttention={deskAttention}
      todaySchedule={todaySchedule}
      weeklyAttendance={weeklyAttendance}
      activityFeed={activityFeed}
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
