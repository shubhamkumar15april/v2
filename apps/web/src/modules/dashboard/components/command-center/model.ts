import type { AttentionLine, DeskCounts } from "@/shared/api/attention";

export type TrendRange = "7D" | "30D" | "All";

/** Check-ins recorded on one calendar day (`day` is YYYY-MM-DD). */
export interface CheckInPoint {
  day: string;
  count: number;
}

export const TREND_RANGES: TrendRange[] = ["7D", "30D", "All"];
export const TREND_RANGE_DAYS: Record<TrendRange, number | null> = { "7D": 7, "30D": 30, All: null };

/** "8 Dec" for a calendar day. */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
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
  activeMembersContext: string;
  checkInsToday: number;
  attendanceContext: string;
  monthlyRevenueMinor: number;
  /** Names the period the figure covers, because the feeds differ. */
  revenueLabel: string;
  outstandingMinor: number;
  renewalsDueCount: number;
  paymentIssuesCount: number;
  checkInSeries: CheckInPoint[];
  /** False when past check-ins could not be read (reception may not): their charts are left out, not drawn as zero. */
  showsAttendanceHistory?: boolean;
  /** Parts of the page's answer that are still on their way: their sections say so instead of showing none or zero. */
  waitingFor?: { figures: boolean; classes: boolean; activity: boolean };
  /** The overview's counters for "Needs attention"; null until they have loaded. */
  desk: DeskCounts | null;
  /** Things to act on that only this page's own reads show, such as a class without a trainer. */
  deskAttention: AttentionLine[];
  todaySchedule: ScheduleItem[];
  weeklyAttendance: WeeklyAttendanceDay[];
  activityFeed: ActivityFeedItem[];
  isFreshWorkspace: boolean;
  onboarding: OnboardingChecklistState;
  quickCheckInQuery?: string;
  onQuickCheckInQueryChange?: (value: string) => void;
  quickCheckInMatches?: QuickCheckInMemberMatch[];
  onQuickCheckInSubmit?: (memberId: string, displayName: string) => Promise<{ ok: boolean; message: string }>;
  error?: string | null;
  loading?: boolean;
}
