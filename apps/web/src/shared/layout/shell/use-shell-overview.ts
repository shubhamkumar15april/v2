"use client";

import { useEffect, useState } from "react";
import type { DeskCounts } from "../../api/attention";
import { getBranchOverview } from "../../api/branch-overview";
import { useSession } from "../../auth/session-context";
import { isDemoMode } from "../../config/mode";

/**
 * Server mode only: the branch name, active-member count and the counters the header shows, for desk roles (owner,
 * manager, reception). GET /overview comes with the app start, so this normally sends nothing.
 * Demo mode reads the demo store instead.
 */
export function useShellOverview(): {
  branchName: string | null;
  activeMembers: number | null;
  /** Null until the overview has loaded. */
  desk: DeskCounts | null;
} {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const [branchName, setBranchName] = useState<string | null>(null);
  const [activeMembers, setActiveMembers] = useState<number | null>(null);
  const [desk, setDesk] = useState<DeskCounts | null>(null);

  useEffect(() => {
    const deskRole = user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
    if (demo || !authenticated || !deskRole) return;
    let active = true;
    void getBranchOverview(apiFetch)
      .then((data) => {
        if (!active) return;
        setBranchName(data.branchName);
        setActiveMembers(data.activeMembers);
        setDesk({
          currency: data.currency,
          openInvoices: data.openInvoicesCount,
          outstandingMinor: data.outstandingMinor,
          renewalsDue: data.renewalsDueCount,
          followUpsDue: data.followUpsDueTodayCount,
          overdueMaintenance: data.overdueMaintenanceCount,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, user?.role]);

  return { branchName, activeMembers, desk };
}
