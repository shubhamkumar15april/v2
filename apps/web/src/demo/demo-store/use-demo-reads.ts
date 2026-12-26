import { useCallback } from "react";
import type { DemoState, DerivedMemberStatus } from "../types";

/** Balances and statuses worked out from the demo state. */
export function useDemoReads(state: DemoState) {
  const getInvoiceAllocatedMinor = useCallback(
    (invoiceId: string) =>
      state.allocations.filter((a) => a.invoiceId === invoiceId).reduce((sum, a) => sum + a.amountMinor, 0),
    [state.allocations],
  );

  const getInvoiceOutstandingMinor = useCallback(
    (invoiceId: string) => {
      const inv = state.invoices.find((i) => i.id === invoiceId);
      if (!inv || inv.status === "void") return 0;
      return Math.max(0, inv.totalMinor - getInvoiceAllocatedMinor(invoiceId));
    },
    [state.invoices, getInvoiceAllocatedMinor],
  );

  const getPaymentAllocatedMinor = useCallback(
    (paymentId: string) =>
      state.allocations.filter((a) => a.paymentId === paymentId).reduce((sum, a) => sum + a.amountMinor, 0),
    [state.allocations],
  );

  const getPaymentRefundedMinor = useCallback(
    (paymentId: string) =>
      state.refunds.filter((r) => r.paymentId === paymentId).reduce((sum, r) => sum + r.amountMinor, 0),
    [state.refunds],
  );

  const getPaymentUnallocatedMinor = useCallback(
    (paymentId: string) => {
      const pay = state.payments.find((p) => p.id === paymentId);
      if (!pay) return 0;
      return pay.amountMinor - getPaymentAllocatedMinor(paymentId) - getPaymentRefundedMinor(paymentId);
    },
    [state.payments, getPaymentAllocatedMinor, getPaymentRefundedMinor],
  );

  const getMemberOutstandingMinor = useCallback(
    (memberId: string) =>
      state.invoices
        .filter((i) => i.memberId === memberId && i.status !== "void")
        .reduce((sum, i) => sum + getInvoiceOutstandingMinor(i.id), 0),
    [state.invoices, getInvoiceOutstandingMinor],
  );

  const getMemberUnallocatedMinor = useCallback(
    (memberId: string) =>
      state.payments
        .filter((p) => p.memberId === memberId)
        .reduce((sum, p) => sum + getPaymentUnallocatedMinor(p.id), 0),
    [state.payments, getPaymentUnallocatedMinor],
  );

  const getDerivedMemberStatus = useCallback(
    (memberId: string): DerivedMemberStatus => {
      const member = state.members.find((m) => m.id === memberId);
      if (!member) return "none";
      if (member.status !== "active") return member.status;

      const today = state.todayGymDay;
      const ms = state.memberships.filter((m) => m.memberId === memberId);
      if (ms.some((m) => m.status === "active" && m.startDate <= today && m.endDate >= today)) {
        return "active";
      }
      if (ms.some((m) => m.status === "frozen")) {
        return "frozen";
      }
      if (ms.some((m) => m.status === "scheduled" && m.startDate > today)) {
        return "scheduled";
      }
      if (ms.length > 0) {
        return "expired";
      }
      return "none";
    },
    [state.members, state.memberships, state.todayGymDay],
  );

  const getMemberActiveMembership = useCallback(
    (memberId: string) => {
      const ms = state.memberships.filter((m) => m.memberId === memberId && m.status !== "cancelled");
      return (
        ms.find((m) => m.status === "active" || m.status === "frozen") ??
        ms.find((m) => m.status === "scheduled") ??
        ms[ms.length - 1] ??
        null
      );
    },
    [state.memberships],
  );

  const getCurrentTrainerForMember = useCallback(
    (memberId: string) => {
      const active = state.trainerAssignments.find((a) => a.memberId === memberId && a.assignedTo === null);
      if (!active) return null;
      return state.trainers.find((t) => t.id === active.trainerId) ?? null;
    },
    [state.trainerAssignments, state.trainers],
  );

  return {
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
  };
}

export type DemoReads = ReturnType<typeof useDemoReads>;
