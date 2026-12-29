"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createInitialDemoState } from "../demo-fixtures";
import type { DemoState, Role } from "../types";
import { UPI_VPA_PATTERN } from "@/shared/lib/upi-vpa";
import type { DemoStep } from "../demo-desk";
import { accessRole, permissionsOf } from "@/shared/lib/permissions";
import { DemoStoreContext, type DemoActionResult, type DemoContextValue } from "./context";
import { DEMO_STORAGE_KEY, loadInitialDemoState } from "./persistence";
import { useDemoBilling } from "./use-demo-billing";
import { useDemoClasses } from "./use-demo-classes";
import { useDemoMembers } from "./use-demo-members";
import { useDemoMemberships } from "./use-demo-memberships";
import { useDemoMessaging } from "./use-demo-messaging";
import { useDemoPlans } from "./use-demo-plans";
import { useDemoReads } from "./use-demo-reads";
import { freshDemoState } from "../demo-dates";

/** The demo's data and actions, with all of its sample data. Only Demo Mode downloads this file. */
export default function LiveDemoStore({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>(createInitialDemoState);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setState(loadInitialDemoState());
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (hydrated && typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
      } catch {
        // Ignore storage quota errors in demo
      }
    }
  }, [state, hydrated]);

  const resetDemo = useCallback(() => {
    const fresh = freshDemoState();
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
    setState(fresh);
  }, []);

  const apply = useCallback(
    <T,>(step: (state: DemoState) => DemoStep<T>): DemoActionResult<T> => {
      const next = step(state);
      if (!next.ok) return next;
      setState(next.state);
      return { ok: true, data: next.data };
    },
    [state],
  );

  const permissions = useMemo(() => permissionsOf({ role: state.activeRole, changes: {} }), [state.activeRole]);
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
      permissions,
      roleName: accessRole(state.activeRole).name,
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
      permissions,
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
