import { useCallback, type Dispatch, type SetStateAction } from "react";
import { addDaysIso } from "@/shared/lib/format";
import type { PersonDetails } from "@/shared/lib/person-details";
import type { DemoActionResult } from "./context";
import type { DemoReads } from "./use-demo-reads";
import type { DemoInvoice, DemoMember, DemoMembership, DemoPayment, DemoState } from "../types";
import { demoIssuedAs } from "../demo-invoice";

/** Members: joining, their trainer and checking in. */
export function useDemoMembers(
  state: DemoState,
  setState: Dispatch<SetStateAction<DemoState>>,
  { getDerivedMemberStatus }: DemoReads,
) {
  const createMember = useCallback(
    (input: {
      firstName: string;
      lastName: string;
      phone: string | null;
      email: string | null;
      notes: string | null;
      details?: PersonDetails;
    }): DemoActionResult<DemoMember> => {
      if (!input.firstName.trim() || !input.lastName.trim()) {
        return { ok: false, error: "First and last name are required." };
      }
      const nextNum = state.memberSeq + 1;
      const member: DemoMember = {
        id: `m_demo_${nextNum}`,
        branchId: state.branch.id,
        memberCode: `M-${String(nextNum).padStart(6, "0")}`,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        notes: input.notes?.trim() || null,
        details: input.details,
        status: "active",
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        memberSeq: prev.memberSeq + 1,
        members: [member, ...prev.members],
      }));
      return { ok: true, data: member };
    },
    [state.memberSeq, state.branch.id, setState],
  );

  const enrollMember = useCallback(
    (input: {
      memberId?: string | null;
      newMember?: {
        firstName: string;
        lastName: string;
        phone: string | null;
        email: string | null;
        notes: string | null;
        details?: PersonDetails;
      };
      planVersionId: string;
      startDate: string;
      trainerId?: string | null;
      discountMinor?: number | null;
      discountReason?: string | null;
      payment?: { amountMinor: number; method: DemoPayment["method"]; externalReference: string | null } | null;
    }): DemoActionResult<{
      member: DemoMember;
      membership: DemoMembership;
      invoice: DemoInvoice;
      payment: DemoPayment | null;
    }> => {
      const plan = state.plans.find((p) => p.versions.some((v) => v.id === input.planVersionId));
      const version = plan?.versions.find((v) => v.id === input.planVersionId);
      if (!plan || !version || !plan.active) {
        return { ok: false, error: "Select an active plan version." };
      }
      // WF-22: same rules and messages as the server (the form shows the fields to management only).
      const discountMinor = input.discountMinor ?? 0;
      if (discountMinor > 0 && !input.discountReason?.trim()) {
        return { ok: false, error: "discountReason is required and must be at most 200 characters." };
      }
      if (discountMinor > version.priceMinor) {
        return { ok: false, error: "discountMinor cannot exceed the plan price." };
      }
      const chargedMinor = version.priceMinor - discountMinor;

      const endDate = addDaysIso(input.startDate, version.durationDays - 1);
      const targetMemberId = input.memberId ?? `m_demo_${state.memberSeq + 1}`;

      const overlap = state.memberships.find(
        (m) =>
          m.memberId === targetMemberId &&
          m.status !== "cancelled" &&
          m.startDate <= endDate &&
          m.endDate >= input.startDate,
      );
      if (overlap) {
        return {
          ok: false,
          error: `Overlaps existing membership (${overlap.startDate} to ${overlap.endDate}).`,
        };
      }

      let resolvedMember = state.members.find((m) => m.id === input.memberId);
      if (!resolvedMember) {
        if (!input.newMember?.firstName.trim() || !input.newMember?.lastName.trim()) {
          return { ok: false, error: "Member first and last name are required." };
        }
        const nextMemNum = state.memberSeq + 1;
        resolvedMember = {
          id: targetMemberId,
          branchId: state.branch.id,
          memberCode: `M-${String(nextMemNum).padStart(6, "0")}`,
          firstName: input.newMember.firstName.trim(),
          lastName: input.newMember.lastName.trim(),
          phone: input.newMember.phone?.trim() || null,
          email: input.newMember.email?.trim() || null,
          notes: input.newMember.notes?.trim() || null,
          details: input.newMember.details,
          status: "active",
          createdAt: new Date().toISOString(),
        };
      }

      const nextInvNum = state.invoiceSeq + 1;
      const membership: DemoMembership = {
        id: `ms_demo_${Date.now()}`,
        memberId: resolvedMember.id,
        planVersionId: version.id,
        previousMembershipId: null,
        startDate: input.startDate,
        endDate,
        status: input.startDate > state.todayGymDay ? "scheduled" : "active",
        cancelEffectiveDate: null,
        priceMinor: chargedMinor,
        currency: version.currency,
      };
      const invoice: DemoInvoice = {
        id: `inv_demo_${nextInvNum}`,
        memberId: resolvedMember.id,
        membershipId: membership.id,
        number: `INV-2026-${String(nextInvNum).padStart(6, "0")}`,
        issueDate: state.todayGymDay,
        dueDate: addDaysIso(state.todayGymDay, 7),
        status: "open",
        totalMinor: chargedMinor,
        currency: version.currency,
        voidReason: null,
        issuedAs: demoIssuedAs(state.branch, resolvedMember),
        discount:
          discountMinor > 0
            ? { listPriceMinor: version.priceMinor, discountMinor, reason: input.discountReason?.trim() || null }
            : null,
        lines: [
          {
            id: `il_demo_${nextInvNum}`,
            description: `${plan.name} (v${version.versionNo})`,
            quantity: 1,
            unitPriceMinor: chargedMinor,
            amountMinor: chargedMinor,
          },
        ],
      };

      const paidMinor = input.payment?.amountMinor ?? 0;
      if (input.payment && (paidMinor <= 0 || paidMinor > chargedMinor)) {
        return { ok: false, error: "Payment amount must be greater than zero and at most the invoice total." };
      }
      const payment: DemoPayment | null = input.payment
        ? {
            id: `pay_${Date.now()}`,
            memberId: resolvedMember.id,
            amountMinor: paidMinor,
            currency: version.currency,
            method: input.payment.method,
            receivedAt: new Date().toISOString(),
            externalReference: input.payment.externalReference?.trim() || null,
          }
        : null;
      if (payment) invoice.status = paidMinor >= chargedMinor ? "paid" : "partially_paid";

      const isNewMember = !state.members.some((m) => m.id === resolvedMember.id);
      setState((prev) => ({
        ...prev,
        payments: payment ? [payment, ...prev.payments] : prev.payments,
        allocations: payment
          ? [
              ...prev.allocations,
              {
                id: `al_${Date.now()}_${invoice.id}`,
                paymentId: payment.id,
                invoiceId: invoice.id,
                amountMinor: paidMinor,
                refundId: null,
                reason: null,
                createdAt: payment.receivedAt,
              },
            ]
          : prev.allocations,
        memberSeq: isNewMember ? prev.memberSeq + 1 : prev.memberSeq,
        invoiceSeq: prev.invoiceSeq + 1,
        // Taking a plan again brings back a member who had left (WF-04).
        members: isNewMember
          ? [resolvedMember, ...prev.members]
          : prev.members.map((m) => (m.id === resolvedMember.id ? { ...m, status: "active" } : m)),
        memberships: [...prev.memberships, membership],
        invoices: [invoice, ...prev.invoices],
        membershipEvents: [
          {
            id: `me_${Date.now()}`,
            membershipId: membership.id,
            type: "created",
            occurredOn: input.startDate,
            detail: `Enrolled on ${plan.name}`,
            createdAt: new Date().toISOString(),
          },
          ...prev.membershipEvents,
        ],
        trainerAssignments: input.trainerId
          ? [
              ...prev.trainerAssignments.map((a) =>
                a.memberId === resolvedMember.id && a.assignedTo === null ? { ...a, assignedTo: prev.todayGymDay } : a,
              ),
              {
                id: `ta_${Date.now()}`,
                memberId: resolvedMember.id,
                trainerId: input.trainerId,
                assignedFrom: prev.todayGymDay,
                assignedTo: null,
              },
            ]
          : prev.trainerAssignments,
      }));

      return { ok: true, data: { member: resolvedMember, membership, invoice, payment } };
    },
    [
      state.plans,
      state.memberships,
      state.members,
      state.memberSeq,
      state.invoiceSeq,
      state.branch,
      state.todayGymDay,
      setState,
    ],
  );

  const assignTrainer = useCallback(
    (memberId: string, trainerId: string): DemoActionResult<void> => {
      const trainer = state.trainers.find((t) => t.id === trainerId && t.status === "active");
      if (!trainer) {
        return { ok: false, error: "Selected trainer is inactive or unavailable." };
      }
      setState((prev) => ({
        ...prev,
        trainerAssignments: [
          ...prev.trainerAssignments.map((a) =>
            a.memberId === memberId && a.assignedTo === null ? { ...a, assignedTo: prev.todayGymDay } : a,
          ),
          {
            id: `ta_${Date.now()}`,
            memberId,
            trainerId,
            assignedFrom: prev.todayGymDay,
            assignedTo: null,
          },
        ],
      }));
      return { ok: true };
    },
    [state.trainers, setState],
  );

  const checkInMember = useCallback(
    (memberId: string, overrideReason?: string): DemoActionResult<void> => {
      const status = getDerivedMemberStatus(memberId);
      if (status === "anonymized") {
        return { ok: false, error: "Anonymized member cannot check in." };
      }
      const recent = state.attendance.find(
        (a) =>
          a.memberId === memberId &&
          Date.now() - new Date(a.checkedInAt).getTime() < 60 * 60 * 1000 &&
          a.gymDay === state.todayGymDay,
      );
      if (recent) {
        return { ok: false, error: `Duplicate check-in blocked (prior check-in at ${recent.checkedInAt}).` };
      }
      if (status !== "active" && !overrideReason?.trim()) {
        return { ok: false, error: "No active membership covering today. Provide an override reason." };
      }

      setState((prev) => ({
        ...prev,
        attendance: [
          {
            id: `att_${Date.now()}`,
            memberId,
            checkedInAt: new Date().toISOString(),
            gymDay: prev.todayGymDay,
            source: status === "active" ? "desk" : "manual_override",
            overrideReason: status === "active" ? null : (overrideReason?.trim() ?? null),
          },
          ...prev.attendance,
        ],
      }));
      return { ok: true };
    },
    [getDerivedMemberStatus, state.attendance, state.todayGymDay, setState],
  );

  return { createMember, enrollMember, assignTrainer, checkInMember };
}
