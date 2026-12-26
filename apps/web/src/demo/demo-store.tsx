"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createInitialDemoState } from "./demo-fixtures";
import { isDemoMode } from "@/shared/config/mode";
import type { DemoState, Role } from "./types";
import { UPI_VPA_PATTERN } from "@/shared/lib/upi-vpa";
import type { DemoStep } from "./demo-desk";
import { DemoStoreContext, type DemoActionResult, type DemoContextValue } from "./demo-store/context";
import { DEMO_STORAGE_KEY, EMPTY_SERVER_STATE, loadInitialDemoState } from "./demo-store/persistence";
import { useDemoBilling } from "./demo-store/use-demo-billing";
import { useDemoClasses } from "./demo-store/use-demo-classes";
import { useDemoMembers } from "./demo-store/use-demo-members";
import { useDemoMemberships } from "./demo-store/use-demo-memberships";
import { useDemoMessaging } from "./demo-store/use-demo-messaging";
import { useDemoPlans } from "./demo-store/use-demo-plans";
import { useDemoReads } from "./demo-store/use-demo-reads";

export { useDemoStore, useOptionalDemoStore } from "./demo-store/context";
export type { DemoActionResult, DemoReminderResult } from "./demo-store/context";

export function DemoStoreProvider({ children }: { children: ReactNode }) {
  const demoEnabled = isDemoMode();
  const [state, setState] = useState<DemoState>(() => (demoEnabled ? createInitialDemoState() : EMPTY_SERVER_STATE));
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (!demoEnabled) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setState(loadInitialDemoState());
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, [demoEnabled]);

  useEffect(() => {
    if (demoEnabled && hydrated && typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
      } catch {
        // Ignore storage quota errors in demo
      }
    }
  }, [demoEnabled, state, hydrated]);

  const resetDemo = useCallback(() => {
    if (!demoEnabled) return;
    const fresh = createInitialDemoState();
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
    setState(fresh);
  }, [demoEnabled]);

  const apply = useCallback(
    <T,>(step: (state: DemoState) => DemoStep<T>): DemoActionResult<T> => {
      const next = step(state);
      if (!next.ok) return next;
      setState(next.state);
      return { ok: true, data: next.data };
    },
    [state],
  );

  const setActiveRole = useCallback((role: Role) => {
    setState((prev) => ({ ...prev, activeRole: role }));
  }, []);

  const updateBranchProfile = useCallback(
    (profile: { address: string; upiVpa: string; upiPayeeName: string }): DemoActionResult<void> => {
      const address = profile.address.trim();
      const upiVpa = profile.upiVpa.trim();
      const upiPayeeName = profile.upiPayeeName.trim();
      if (address.length > 500) return { ok: false, error: "address is required and must be at most 500 characters." };
      if (upiVpa.length > 255) return { ok: false, error: "upiVpa is required and must be at most 255 characters." };
      if (upiVpa && !UPI_VPA_PATTERN.test(upiVpa)) return { ok: false, error: "Invalid UPI ID." };
      if (upiPayeeName.length > 100)
        return { ok: false, error: "upiPayeeName is required and must be at most 100 characters." };
      setState((prev) => ({
        ...prev,
        branch: {
          ...prev.branch,
          address: address || null,
          upiVpa: upiVpa || null,
          upiPayeeName: upiPayeeName || null,
        },
      }));
      return { ok: true };
    },
    [],
  );

  const reads = useDemoReads(state);
  const {
    getInvoiceAllocatedMinor,
    getInvoiceOutstandingMinor,
    getPaymentAllocatedMinor,
    getPaymentRefundedMinor,
    getPaymentUnallocatedMinor,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getCurrentTrainerForMember,
  } = reads;
  const { createMember, enrollMember, assignTrainer, checkInMember } = useDemoMembers(state, setState, reads);
  const { freezeMembership, resumeMembership, cancelMembership, renewMembership } = useDemoMemberships(state, setState);
  const { recordPayment, refundPayment, voidInvoice } = useDemoBilling(state, setState, reads);
  const { createPlan, createPlanVersion, archivePlan } = useDemoPlans(state, setState);
  const { createClass, updateClassDelivery, assignClassTrainer, bookClass, cancelBooking, cancelClass } =
    useDemoClasses(state, setState);
  const { setMessagingConsent, queueReminder } = useDemoMessaging(state, setState);

  const value = useMemo<DemoContextValue>(
    () => ({
      state,
      apply,
      setActiveRole,
      updateBranchProfile,
      resetDemo,
      getDerivedMemberStatus,
      getMemberActiveMembership,
      getMemberOutstandingMinor,
      getMemberUnallocatedMinor,
      getInvoiceAllocatedMinor,
      getInvoiceOutstandingMinor,
      getPaymentAllocatedMinor,
      getPaymentRefundedMinor,
      getPaymentUnallocatedMinor,
      getCurrentTrainerForMember,
      createMember,
      enrollMember,
      freezeMembership,
      resumeMembership,
      cancelMembership,
      renewMembership,
      assignTrainer,
      checkInMember,
      recordPayment,
      refundPayment,
      voidInvoice,
      createPlan,
      createPlanVersion,
      archivePlan,
      createClass,
      updateClassDelivery,
      assignClassTrainer,
      bookClass,
      cancelBooking,
      cancelClass,
      setMessagingConsent,
      queueReminder,
    }),
    [
      state,
      apply,
      setActiveRole,
      updateBranchProfile,
      resetDemo,
      getDerivedMemberStatus,
      getMemberActiveMembership,
      getMemberOutstandingMinor,
      getMemberUnallocatedMinor,
      getInvoiceAllocatedMinor,
      getInvoiceOutstandingMinor,
      getPaymentAllocatedMinor,
      getPaymentRefundedMinor,
      getPaymentUnallocatedMinor,
      getCurrentTrainerForMember,
      createMember,
      enrollMember,
      freezeMembership,
      resumeMembership,
      cancelMembership,
      renewMembership,
      assignTrainer,
      checkInMember,
      recordPayment,
      refundPayment,
      voidInvoice,
      createPlan,
      createPlanVersion,
      archivePlan,
      createClass,
      updateClassDelivery,
      assignClassTrainer,
      bookClass,
      cancelBooking,
      cancelClass,
      setMessagingConsent,
      queueReminder,
    ],
  );

  return <DemoStoreContext.Provider value={value}>{children}</DemoStoreContext.Provider>;
}
