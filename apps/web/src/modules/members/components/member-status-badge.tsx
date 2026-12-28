import React from "react";
import type { DerivedMemberStatus } from "@/demo/types";
import { StatusBadge, type ForgeStatusTone } from "@/shared/ui/status-badge";

const MAP: Record<DerivedMemberStatus | "cancelled", { tone: ForgeStatusTone; label: string }> = {
  active: { tone: "active", label: "Active" },
  frozen: { tone: "warning", label: "Frozen" },
  scheduled: { tone: "scheduled", label: "Scheduled" },
  expired: { tone: "danger", label: "Expired" },
  // A membership can be cancelled; a member never is.
  cancelled: { tone: "neutral", label: "Cancelled" },
  none: { tone: "neutral", label: "No plan" },
  inactive: { tone: "neutral", label: "Left the gym" },
  anonymized: { tone: "neutral", label: "Anonymized" },
};

export function MemberStatusBadge({ status }: { status: DerivedMemberStatus | string }) {
  const cfg = MAP[status as DerivedMemberStatus] ?? MAP.none;
  return <StatusBadge tone={cfg.tone} label={cfg.label} />;
}
