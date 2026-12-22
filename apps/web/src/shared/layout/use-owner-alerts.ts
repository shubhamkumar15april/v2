"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "../auth/session-context";
import { useCustomization } from "../customization/preferences";
import { isDemoMode } from "../config/mode";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "../lib/format";
import { alertLines, demoOwnerAlerts, getOwnerAlerts, type AlertLine, type OwnerAlerts } from "../api/alerts";

/** How often open pages re-read the alerts while nothing else asks (5 minutes). */
export const OWNER_ALERTS_REFRESH_MS = 5 * 60 * 1000;

/**
 * Owner and Manager alerts with the user's alert switches applied. Other roles get nothing (GET /alerts is
 * management only). Read once, then again on `refresh()` (the bell calls it when opened), when the window
 * regains focus, and every five minutes; not on every navigation.
 */
export function useOwnerAlerts(): {
  alerts: OwnerAlerts | null;
  lines: AlertLine[];
  enabled: boolean;
  refresh: () => void;
} {
  const demo = isDemoMode();
  const [readCount, setReadCount] = useState(0);
  const refresh = useCallback(() => setReadCount((n) => n + 1), []);
  const { authenticated, user, apiFetch, branchId } = useSession();
  const { prefs } = useCustomization();
  const demoStore = useDemoStore();
  const role = demo ? demoStore.state.activeRole : (user?.role ?? null);
  const enabled = role === "owner" || role === "manager";
  const [serverAlerts, setServerAlerts] = useState<OwnerAlerts | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !enabled) return;
    let active = true;
    getOwnerAlerts(apiFetch)
      .then((data) => {
        if (active) setServerAlerts(data);
      })
      .catch(() => {
        if (active) setServerAlerts(null);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, enabled, readCount]);

  useEffect(() => {
    if (demo || !authenticated || !enabled) return;
    const timer = window.setInterval(refresh, OWNER_ALERTS_REFRESH_MS);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [authenticated, demo, enabled, refresh]);

  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor } = demoStore;
  const demoAlerts = useMemo(
    () => (demo && enabled ? demoOwnerAlerts(state, { getDerivedMemberStatus, getInvoiceOutstandingMinor }) : null),
    [demo, enabled, getDerivedMemberStatus, getInvoiceOutstandingMinor, state],
  );
  const alerts = enabled ? (demo ? demoAlerts : serverAlerts) : null;
  const lines = useMemo(
    () => (alerts ? alertLines(alerts, prefs.alerts, formatMoneyMinor) : []),
    [alerts, prefs.alerts],
  );
  return { alerts, lines, enabled, refresh };
}
