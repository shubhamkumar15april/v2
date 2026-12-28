import { useCallback, type Dispatch, type SetStateAction } from "react";
import { addDaysIso, diffDaysIso } from "@/shared/lib/format";
import type { DemoActionResult } from "./context";
import type { DemoInvoice, DemoMembership, DemoState } from "../types";
import { demoIssuedAs } from "../demo-invoice";

/** Memberships after joining: freeze, resume, cancel and renew. */
export function useDemoMemberships(state: DemoState, setState: Dispatch<SetStateAction<DemoState>>) {
  const freezeMembership = useCallback(
    (input: {
      membershipId: string;
      startDate: string;
      plannedResumeDate: string;
      reason: string;
    }): DemoActionResult<void> => {
      const ms = state.memberships.find((m) => m.id === input.membershipId);
      if (!ms || ms.status !== "active") {
        return { ok: false, error: "Only active memberships can be frozen." };
      }
      if (!input.reason.trim()) {
        return { ok: false, error: "Freeze reason is required." };
      }
      if (input.plannedResumeDate <= input.startDate) {
        return { ok: false, error: "Planned resume date must be after freeze start date." };
      }
      const plan = state.plans.find((p) => p.versions.some((v) => v.id === ms.planVersionId));
      const pv = plan?.versions.find((v) => v.id === ms.planVersionId);
      if (!pv?.freezeAllowed) {
        return { ok: false, error: "This plan version does not allow freezing." };
      }
      const days = diffDaysIso(input.plannedResumeDate, input.startDate);
      const maxAllowed = Math.min(30, pv.maxFreezeDays);
      if (days > maxAllowed) {
        return { ok: false, error: `Freeze exceeds the maximum allowed ${maxAllowed} days.` };
      }
      const hasLater = state.memberships.some(
        (other) =>
          other.memberId === ms.memberId &&
          other.id !== ms.id &&
          other.status !== "cancelled" &&
          other.startDate > ms.endDate,
      );
      if (hasLater) {
        return { ok: false, error: "Cannot freeze because a later scheduled renewal exists." };
      }

      const freezeNow = input.startDate <= state.todayGymDay;
      const remainingDays = freezeNow ? diffDaysIso(ms.endDate, input.startDate) + 1 : 0;

      setState((prev) => ({
        ...prev,
        freezes: [
          ...prev.freezes,
          {
            id: `frz_${Date.now()}`,
            membershipId: ms.id,
            startDate: input.startDate,
            plannedResumeDate: input.plannedResumeDate,
            remainingDays,
            resumedOn: null,
            newEndDate: null,
            status: freezeNow ? "active" : "scheduled",
            reason: input.reason.trim(),
          },
        ],
        memberships: prev.memberships.map((m) => (m.id === ms.id && freezeNow ? { ...m, status: "frozen" } : m)),
        membershipEvents: [
          {
            id: `me_${Date.now()}`,
            membershipId: ms.id,
            type: freezeNow ? "frozen" : "freeze_scheduled",
            occurredOn: input.startDate,
            detail: `Freeze until ${input.plannedResumeDate} (${input.reason.trim()})`,
            createdAt: new Date().toISOString(),
          },
          ...prev.membershipEvents,
        ],
      }));
      return { ok: true };
    },
    [state.memberships, state.plans, state.todayGymDay, setState],
  );

  const resumeMembership = useCallback(
    (membershipId: string): DemoActionResult<void> => {
      const ms = state.memberships.find((m) => m.id === membershipId);
      const frz = state.freezes.find((f) => f.membershipId === membershipId && f.status === "active");
      if (!ms || ms.status !== "frozen" || !frz) {
        return { ok: false, error: "No active freeze found for this membership." };
      }
      const r = state.todayGymDay;
      const newEndDate = addDaysIso(r, frz.remainingDays - 1);

      setState((prev) => ({
        ...prev,
        memberships: prev.memberships.map((m) =>
          m.id === membershipId ? { ...m, status: "active", endDate: newEndDate } : m,
        ),
        freezes: prev.freezes.map((f) => (f.id === frz.id ? { ...f, status: "resumed", resumedOn: r, newEndDate } : f)),
        membershipEvents: [
          {
            id: `me_${Date.now()}`,
            membershipId,
            type: "resumed",
            occurredOn: r,
            detail: `Resumed on ${r}; end date updated ${ms.endDate} -> ${newEndDate}`,
            createdAt: new Date().toISOString(),
          },
          ...prev.membershipEvents,
        ],
      }));
      return { ok: true };
    },
    [state.memberships, state.freezes, state.todayGymDay, setState],
  );

  const cancelMembership = useCallback(
    (membershipId: string, reason: string): DemoActionResult<void> => {
      const why = reason.trim();
      if (!why || why.length > 300)
        return { ok: false, error: "reason is required and must be at most 300 characters." };
      setState((prev) => ({
        ...prev,
        memberships: prev.memberships.map((m) =>
          m.id === membershipId
            ? {
                ...m,
                status: "cancelled",
                endDate: m.startDate > prev.todayGymDay ? m.startDate : prev.todayGymDay,
              }
            : m,
        ),
        membershipEvents: [
          {
            id: `me_${Date.now()}`,
            membershipId,
            type: "cancelled",
            occurredOn: prev.todayGymDay,
            detail: `Membership cancelled (no automatic refund). Reason: ${why}`,
            createdAt: new Date().toISOString(),
          },
          ...prev.membershipEvents,
        ],
      }));
      return { ok: true };
    },
    [setState],
  );

  const renewMembership = useCallback(
    (input: {
      membershipId: string;
      planVersionId: string;
    }): DemoActionResult<{ membership: DemoMembership; invoice: DemoInvoice }> => {
      const target = state.memberships.find((m) => m.id === input.membershipId);
      if (!target || target.status === "frozen" || target.status === "scheduled" || target.status === "cancelled") {
        return { ok: false, error: "Frozen, scheduled, or cancelled memberships cannot be renewed." };
      }
      const plan = state.plans.find((p) => p.versions.some((v) => v.id === input.planVersionId));
      const pv = plan?.versions.find((v) => v.id === input.planVersionId);
      if (!plan || !pv || !plan.active) {
        return { ok: false, error: "Select an active plan version." };
      }

      const startDate = target.endDate >= state.todayGymDay ? addDaysIso(target.endDate, 1) : state.todayGymDay;
      const endDate = addDaysIso(startDate, pv.durationDays - 1);
      const nextInv = state.invoiceSeq + 1;

      const renewal: DemoMembership = {
        id: `ms_demo_${Date.now()}`,
        memberId: target.memberId,
        planVersionId: pv.id,
        previousMembershipId: target.id,
        startDate,
        endDate,
        status: startDate === state.todayGymDay ? "active" : "scheduled",
        cancelEffectiveDate: null,
        priceMinor: pv.priceMinor,
        currency: pv.currency,
      };

      const invoice: DemoInvoice = {
        id: `inv_demo_${nextInv}`,
        memberId: target.memberId,
        membershipId: renewal.id,
        number: `INV-2026-${String(nextInv).padStart(6, "0")}`,
        issueDate: state.todayGymDay,
        dueDate: addDaysIso(state.todayGymDay, 7),
        status: "open",
        totalMinor: pv.priceMinor,
        currency: pv.currency,
        voidReason: null,
        issuedAs: demoIssuedAs(
          state.branch,
          state.members.find((m) => m.id === target.memberId),
        ),
        lines: [
          {
            id: `il_demo_${nextInv}`,
            description: `Renewal: ${plan.name} (v${pv.versionNo})`,
            quantity: 1,
            unitPriceMinor: pv.priceMinor,
            amountMinor: pv.priceMinor,
          },
        ],
      };

      setState((prev) => ({
        ...prev,
        invoiceSeq: prev.invoiceSeq + 1,
        memberships: [...prev.memberships, renewal],
        invoices: [invoice, ...prev.invoices],
        membershipEvents: [
          {
            id: `me_${Date.now()}`,
            membershipId: renewal.id,
            type: "renewed",
            occurredOn: startDate,
            detail: `Renewed from ${target.id}`,
            createdAt: new Date().toISOString(),
          },
          ...prev.membershipEvents,
        ],
      }));
      return { ok: true, data: { membership: renewal, invoice } };
    },
    [state.memberships, state.members, state.branch, state.plans, state.todayGymDay, state.invoiceSeq, setState],
  );

  return { freezeMembership, resumeMembership, cancelMembership, renewMembership };
}
