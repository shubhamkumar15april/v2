"use client";

import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";

/** The current branch's IANA time zone (demo branch in demo mode); `undefined` falls back to the browser's zone. */
export function useBranchTimeZone(): string | undefined {
  const { state } = useDemoStore();
  const { branches } = useSession();
  if (isDemoMode()) return state.branch.timeZone;
  return branches.find((branch) => branch.isCurrent)?.timeZone;
}
