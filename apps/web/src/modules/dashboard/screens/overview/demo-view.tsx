"use client";

import React, { useMemo, useState } from "react";
import {
  CommandCenterView,
  type ActivityFeedItem,
  type CheckInPoint,
  type ScheduleItem,
  type WeeklyAttendanceDay,
} from "../../components/command-center";
import { holdsSeat } from "@/demo/demo-desk";
import { useDemoStore } from "@/demo/demo-store";
import { demoRenewalsDue } from "@/demo/demo-renewals";
import { demoDeskCounts } from "@/shared/api/attention";
import { formatMoneyMinor, formatDate, formatTime } from "@/shared/lib/format";
import { formatRelativeMinutes, useHydratedNowMs, buildWeeklyAttendance } from "./shared";

export function DemoOverviewView() {
  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor, checkInMember } = useDemoStore();
  const [quickQuery, setQuickQuery] = useState("");
  const nowMs = useHydratedNowMs();
  const today = state.todayGymDay;

  const activeMembers = state.members.filter((m) => getDerivedMemberStatus(m.id) === "active").length;
  const checkInsToday = state.attendance.filter((a) => a.gymDay === today).length;
  const openInvoices = state.invoices.filter((inv) => inv.status !== "void" && getInvoiceOutstandingMinor(inv.id) > 0);
  const totalOutstandingMinor = openInvoices.reduce((sum, inv) => sum + getInvoiceOutstandingMinor(inv.id), 0);
  const monthlyRevenueMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) - state.refunds.reduce((s, r) => s + r.amountMinor, 0);

  const renewalsDue = demoRenewalsDue(state);

  const upcomingClasses = state.classes.filter((c) => c.status !== "cancelled");

  const checkInSeries: CheckInPoint[] = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const a of state.attendance) byDay.set(a.gymDay, (byDay.get(a.gymDay) ?? 0) + 1);
    return Array.from(byDay, ([day, count]) => ({ day, count }));
  }, [state.attendance]);

  const weeklyAttendance: WeeklyAttendanceDay[] = useMemo(() => {
    const dayCounts = new Map<string, number>();
    for (const a of state.attendance) {
      dayCounts.set(a.gymDay, (dayCounts.get(a.gymDay) ?? 0) + 1);
    }
    return buildWeeklyAttendance(Array.from(dayCounts.entries()).map(([day, count]) => ({ day, count })));
  }, [state.attendance]);

  const trainerById = new Map(state.trainers.map((t) => [t.id, t.name]));

  const todaySchedule: ScheduleItem[] = upcomingClasses.slice(0, 4).map((cls) => ({
    id: cls.id,
    timeLabel: formatTime(cls.startsAt, state.branch.timeZone),
    name: cls.name,
    bookedCount: state.bookings.filter((b) => b.classId === cls.id && holdsSeat(b)).length,
    capacity: cls.capacity,
    trainerName: cls.trainerId ? (trainerById.get(cls.trainerId) ?? null) : null,
  }));

  const activityFeed: ActivityFeedItem[] = [
    ...state.attendance.slice(0, 3).map((a) => {
      const m = state.members.find((mem) => mem.id === a.memberId);
      const memberName = m ? `${m.firstName} ${m.lastName}`.trim() : "Member";
      return {
        id: a.id,
        timeAgo: formatRelativeMinutes(a.checkedInAt, nowMs),
        title: `${memberName} checked in`,
        detail: `Today, ${formatDate(a.gymDay)}`,
        href: m ? `/members/view?id=${m.id}` : "/attendance",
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
      .filter((m) => `${m.firstName} ${m.lastName} ${m.memberCode} ${m.phone ?? ""}`.toLowerCase().includes(q))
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
      activeMembersContext={`${state.members.length} total members in directory`}
      checkInsToday={checkInsToday}
      attendanceContext={`Today, ${formatDate(today)}`}
      monthlyRevenueMinor={monthlyRevenueMinor}
      revenueLabel="Net collections"
      outstandingMinor={totalOutstandingMinor}
      renewalsDueCount={renewalsDue.length}
      paymentIssuesCount={openInvoices.length}
      checkInSeries={checkInSeries}
      desk={demoDeskCounts(state, getInvoiceOutstandingMinor)}
      deskAttention={[]}
      todaySchedule={todaySchedule}
      weeklyAttendance={weeklyAttendance}
      activityFeed={activityFeed}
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
