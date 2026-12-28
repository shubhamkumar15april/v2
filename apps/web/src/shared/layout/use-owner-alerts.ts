"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "../auth/session-context";
import { useCustomization } from "../customization/preferences";
import { isDemoMode } from "../config/mode";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "../lib/format";
import {
  ALERT_KINDS,
  alertLines,
  demoOwnerAlerts,
  getOwnerAlerts,
  type AlertLine,
  type OwnerAlerts,
} from "../api/alerts";

/** How old the alerts may get on a page somebody is looking at (5 minutes). */
export const OWNER_ALERTS_REFRESH_MS = 5 * 60 * 1000;

/**
 * Owner and Manager alerts with the user's alert switches applied. Other roles get nothing (GET /alerts is
 * management only). Read once, then again on `refresh()` (the bell calls it when opened) and whenever a visible page's
 * alerts are five minutes old. A hidden tab sends nothing; it catches up when it is shown again.
 * A failed read keeps the last answer and says so in `status`, so "no alerts" is only ever said when it is true.
 */
export function useOwnerAlerts(): {
  alerts: OwnerAlerts | null;
  lines: AlertLine[];
  enabled: boolean;
  status: "loading" | "ready" | "error";
  /** Every alert kind is switched off in the settings. */
  allOff: boolean;
  refresh: () => void;
} {
  const demo = isDemoMode();
  const [readCount, setReadCount] = useState(0);
  const readAt = useRef(0);
  const refresh = useCallback(() => setReadCount((n) => n + 1), []);
  const { authenticated, user, apiFetch, branchId } = useSession();
  const { prefs } = useCustomization();
  const demoStore = useDemoStore();
  const role = demo ? demoStore.state.activeRole : (user?.role ?? null);
  const enabled = role === "owner" || role === "manager";
  const [answer, setAnswer] = useState<{ branchId: string | null; alerts: OwnerAlerts | null; failed: boolean }>({
    branchId: null,
    alerts: null,
    failed: false,
  });

  useEffect(() => {
    if (demo || !authenticated || !enabled) return;
    let active = true;
    readAt.current = Date.now();
    getOwnerAlerts(apiFetch)
      .then((data) => {
        if (active) setAnswer({ branchId, alerts: data, failed: false });
      })
      .catch(() => {
        if (!active) return;
        setAnswer((last) => ({
          branchId,
          alerts: last.branchId === branchId ? last.alerts : null,
          failed: true,
        }));
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, enabled, readCount]);

  useEffect(() => {
    if (demo || !authenticated || !enabled) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      const left = readAt.current + OWNER_ALERTS_REFRESH_MS - Date.now();
      if (left > 0) {
        timer = window.setTimeout(schedule, left);
        return;
      }
      readAt.current = Date.now();
      refresh();
      timer = window.setTimeout(schedule, OWNER_ALERTS_REFRESH_MS);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [authenticated, demo, enabled, refresh]);

  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor } = demoStore;
  const demoAlerts = useMemo(
    () =>
      isDemoMode() && enabled
        ? demoOwnerAlerts(state, {
            getDerivedMemberStatus,
            getInvoiceOutstandingMinor,
          })
        : null,
    [enabled, getDerivedMemberStatus, getInvoiceOutstandingMinor, state],
  );
  // Another branch's answer is never shown.
  const current = answer.branchId === branchId ? answer : null;
  const alerts = enabled ? (demo ? demoAlerts : (current?.alerts ?? null)) : null;
  const status = demo ? "ready" : current?.failed ? "error" : alerts ? "ready" : "loading";
  const allOff = ALERT_KINDS.every(({ id }) => !prefs.alerts[id]);
  const lines = useMemo(
    () => (alerts ? alertLines(alerts, prefs.alerts, formatMoneyMinor) : []),
    [alerts, prefs.alerts],
  );
  return { alerts, lines, enabled, status, allOff, refresh };
}
