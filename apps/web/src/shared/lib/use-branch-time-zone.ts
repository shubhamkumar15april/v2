"use client";

import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { dayInZone } from "@/shared/lib/zoned-time";

/** The current branch's IANA time zone (demo branch in demo mode); `undefined` falls back to the browser's zone. */
export function useBranchTimeZone(): string | undefined {
  const { state } = useDemoStore();
  const { branchTimeZone } = useSession();
  if (isDemoMode()) return state.branch.timeZone;
  return branchTimeZone ?? undefined;
}

/**
 * Today's date (`YYYY-MM-DD`) at the current branch, for date fields that default to today. Never the UTC day: before
 * 05:30 in Asia/Kolkata the UTC day is still yesterday (architecture review AR-02). The zone comes with the session, so
 * it is known before any screen shows.
 */
export function useBranchToday(): string {
  return dayInZone(new Date(), useBranchTimeZone());
}
