"use client";

import React, { useMemo, useState } from "react";
import {
  CommandCenterView,
  type ActivityFeedItem,
  type AttentionItem,
  type RevenuePoint,
  type ScheduleItem,
  type WeeklyAttendanceDay,
} from "../../components/command-center";
import { useDemoStore } from "@/demo/demo-store";
import { diffDaysIso, formatMoneyMinor } from "@/shared/lib/format";
import { formatRelativeMinutes, useHydratedNowMs, buildWeeklyAttendance } from "./shared";

export function DemoOverviewView() {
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
