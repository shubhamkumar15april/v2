// Pure helpers for the member profile, shared by the server and demo views (no React, no data access).
import { diffDaysIso, formatDate, formatStatus } from "@/shared/lib/format";
import type { SummaryTone } from "@/shared/ui/summary-card";

export interface MembershipFacts {
  status: string;
  startDate: string;
  endDate: string;
  planName?: string | null;
}

export interface Standing {
  value: string;
  hint: string;
  tone: SummaryTone;
}

/** The membership the profile is about: the live one (active, frozen or scheduled), else the latest. */
export function currentMembership<T extends { status: string }>(memberships: readonly T[]): T | null {
  return (
    memberships.find((m) => m.status === "active" || m.status === "frozen" || m.status === "scheduled") ??
    memberships[0] ??
    null
  );
}

/** "12 days left", "Ends today", "Starts 1 Dec 2026"… for the at-a-glance tile, from branch-day dates. */
export function membershipStanding(membership: MembershipFacts | null, today: string): Standing {
  if (!membership) return { value: "No plan", hint: "Enroll the member in a plan", tone: "warning" };
  const plan = membership.planName || "Membership";
  const ends = formatDate(membership.endDate);
  switch (membership.status) {
    case "active": {
      const left = diffDaysIso(membership.endDate, today);
      if (left < 0) return { value: "Ended", hint: `${plan} · ended ${ends}`, tone: "danger" };
      if (left === 0) return { value: "Ends today", hint: plan, tone: "warning" };
      return {
        value: `${left} day${left === 1 ? "" : "s"} left`,
        hint: `${plan} · ends ${ends}`,
        tone: left <= 7 ? "warning" : "success",
      };
    }
    case "scheduled":
      return { value: `Starts ${formatDate(membership.startDate)}`, hint: `${plan} · ends ${ends}`, tone: "accent" };
    case "frozen":
      return { value: "Frozen", hint: `${plan} · end date moves when resumed`, tone: "warning" };
    case "expired":
      return { value: "Expired", hint: `${plan} · ended ${ends}`, tone: "danger" };
    case "cancelled":
      return { value: "Cancelled", hint: plan, tone: "danger" };
    default:
      return { value: formatStatus(membership.status), hint: plan, tone: "neutral" };
  }
}

const CHECK_IN_SOURCES: Record<string, string> = {
  desk: "Front desk",
  manual_override: "Override",
  biometric: "Biometric",
  portal: "Member portal",
  qr: "QR code",
};

/** A readable label for an attendance source code ("desk" → "Front desk"). */
export function checkInSourceLabel(source: string): string {
  return CHECK_IN_SOURCES[source] ?? formatStatus(source);
}

/** "1 Aug 2026 → Present" for a trainer assignment. */
export function assignmentPeriod(from: string, to: string | null): string {
  return `${formatDate(from)} → ${to ? formatDate(to) : "Present"}`;
}
