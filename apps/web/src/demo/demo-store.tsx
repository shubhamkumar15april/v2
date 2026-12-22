"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createInitialDemoState } from "./demo-fixtures";
import { isDemoMode } from "@/shared/config/mode";
import type {
  DemoBooking,
  DemoClass,
  DemoClassDeliveryMode,
  DemoInvoice,
  DemoMember,
  DemoMembership,
  DemoMessagingConsent,
  DemoReminder,
  DemoReminderChannel,
  DemoPayment,
  DemoPlan,
  DemoState,
  DemoTrainer,
  DerivedMemberStatus,
  Role,
} from "./types";
import { addDaysIso, diffDaysIso } from "@/shared/lib/format";

export interface DemoActionResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

interface DemoContextValue {
  state: DemoState;
  setActiveRole: (role: Role) => void;
  resetDemo: () => void;
  getDerivedMemberStatus: (memberId: string) => DerivedMemberStatus;
  getMemberActiveMembership: (memberId: string) => DemoMembership | null;
  getMemberOutstandingMinor: (memberId: string) => number;
  getMemberUnallocatedMinor: (memberId: string) => number;
  getInvoiceAllocatedMinor: (invoiceId: string) => number;
  getInvoiceOutstandingMinor: (invoiceId: string) => number;
  getPaymentAllocatedMinor: (paymentId: string) => number;
  getPaymentRefundedMinor: (paymentId: string) => number;
  getPaymentUnallocatedMinor: (paymentId: string) => number;
  getCurrentTrainerForMember: (memberId: string) => DemoTrainer | null;
  createMember: (input: {
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
    notes: string | null;
  }) => DemoActionResult<DemoMember>;
  enrollMember: (input: {
    memberId?: string | null;
    newMember?: {
      firstName: string;
      lastName: string;
      phone: string | null;
      email: string | null;
      notes: string | null;
    };
    planVersionId: string;
    startDate: string;
    trainerId?: string | null;
    discountMinor?: number | null;
    discountReason?: string | null;
    /** A first payment against the new invoice, recorded in the same update (the join flow's Review step). */
    payment?: { amountMinor: number; method: DemoPayment["method"]; externalReference: string | null } | null;
  }) => DemoActionResult<{
    member: DemoMember;
    membership: DemoMembership;
    invoice: DemoInvoice;
    payment: DemoPayment | null;
  }>;
  freezeMembership: (input: {
    membershipId: string;
    startDate: string;
    plannedResumeDate: string;
    reason: string;
  }) => DemoActionResult<void>;
  resumeMembership: (membershipId: string) => DemoActionResult<void>;
  cancelMembership: (membershipId: string) => DemoActionResult<void>;
  renewMembership: (input: {
    membershipId: string;
    planVersionId: string;
  }) => DemoActionResult<{ membership: DemoMembership; invoice: DemoInvoice }>;
  assignTrainer: (memberId: string, trainerId: string) => DemoActionResult<void>;
  checkInMember: (memberId: string, overrideReason?: string) => DemoActionResult<void>;
  recordPayment: (input: {
    memberId: string;
    amountMinor: number;
    method: DemoPayment["method"];
    externalReference: string | null;
  }) => DemoActionResult<DemoPayment>;
  refundPayment: (input: {
    paymentId: string;
    amountMinor: number;
    reason: string;
    deallocations: { invoiceId: string; amountMinor: number }[];
  }) => DemoActionResult<void>;
  voidInvoice: (invoiceId: string, reason: string) => DemoActionResult<void>;
  createPlan: (input: {
    name: string;
    description: string;
    durationDays: number;
    priceMinor: number;
    freezeAllowed: boolean;
    maxFreezeDays: number;
  }) => DemoActionResult<DemoPlan>;
  createPlanVersion: (input: {
    planId: string;
    durationDays: number;
    priceMinor: number;
    freezeAllowed: boolean;
    maxFreezeDays: number;
    effectiveFrom?: string;
  }) => DemoActionResult<void>;
  archivePlan: (planId: string) => DemoActionResult<void>;
  createClass: (input: {
    name: string;
    trainerId: string | null;
    startsAt: string;
    endsAt: string;
    capacity: number;
    deliveryMode?: DemoClassDeliveryMode;
    meetingUrl?: string | null;
    location?: string | null;
  }) => DemoActionResult<DemoClass>;
  updateClassDelivery: (input: {
    classId: string;
    deliveryMode: DemoClassDeliveryMode;
    meetingUrl?: string | null;
    location?: string | null;
  }) => DemoActionResult<DemoClass>;
  bookClass: (classId: string, memberId: string) => DemoActionResult<DemoBooking>;
  cancelBooking: (bookingId: string) => DemoActionResult<void>;
  cancelClass: (classId: string) => DemoActionResult<void>;
  /** PUT /members/{id}/messaging-consent. */
  setMessagingConsent: (
    memberId: string,
    consent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean; source: string },
  ) => DemoActionResult<DemoMessagingConsent>;
  /** POST /integrations/reminders: queued when the member opted in to the channel, else skipped_opt_out. */
  queueReminder: (input: {
    memberId: string;
    channel: DemoReminderChannel;
    templateKey: string;
    idempotencyKey: string | null;
    payload: Record<string, unknown>;
  }) => DemoActionResult<DemoReminderResult>;
}

export type DemoReminderResult =
  | { deduplicated: false; id: string; status: DemoReminder["status"]; optedIn: boolean; recipient: string }
  | { deduplicated: true };

const DemoStoreContext = createContext<DemoContextValue | null>(null);
const DEMO_STORAGE_KEY = "forge.demo.state.v1";

const EMPTY_SERVER_STATE: DemoState = {
  todayGymDay: new Date().toISOString().slice(0, 10),
  activeRole: "owner",
  branch: {
    id: "",
    name: "",
    timeZone: "UTC",
    currency: "INR",
    defaultCountryCode: "+91",
    financialYearStartMonth: 4,
  },
  members: [],
  trainers: [],
  trainerAssignments: [],
  plans: [],
  memberships: [],
  membershipEvents: [],
  freezes: [],
  invoices: [],
  payments: [],
  allocations: [],
  refunds: [],
  attendance: [],
  classes: [],
  bookings: [],
  invoiceSeq: 0,
  memberSeq: 0,
};

function loadInitialDemoState(): DemoState {
  if (!isDemoMode()) return EMPTY_SERVER_STATE;
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as DemoState;
      }
    } catch {
      // Fallback to fresh fixtures
    }
  }
  return createInitialDemoState();
}

export function DemoStoreProvider({ children }: { children: React.ReactNode }) {
  const demoEnabled = isDemoMode();
  const [state, setState] = useState<DemoState>(() => (demoEnabled ? createInitialDemoState() : EMPTY_SERVER_STATE));
  const [hydrated, setHydrated] = useState(false);

  React.useEffect(() => {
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

  React.useEffect(() => {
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

  const setActiveRole = useCallback((role: Role) => {
    setState((prev) => ({ ...prev, activeRole: role }));
  }, []);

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
      if (member.status === "anonymized") return "anonymized";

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

  const createMember = useCallback(
    (input: {
      firstName: string;
      lastName: string;
      phone: string | null;
      email: string | null;
      notes: string | null;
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
    [state.memberSeq, state.branch.id],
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
        members: isNewMember ? [resolvedMember, ...prev.members] : prev.members,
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
      state.branch.id,
      state.todayGymDay,
    ],
  );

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
    [state.memberships, state.plans, state.todayGymDay],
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
    [state.memberships, state.freezes, state.todayGymDay],
  );

  const cancelMembership = useCallback((membershipId: string): DemoActionResult<void> => {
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
          detail: "Membership cancelled (no automatic refund)",
          createdAt: new Date().toISOString(),
        },
        ...prev.membershipEvents,
      ],
    }));
    return { ok: true };
  }, []);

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
    [state.memberships, state.plans, state.todayGymDay, state.invoiceSeq],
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
    [state.trainers],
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
    [getDerivedMemberStatus, state.attendance, state.todayGymDay],
  );

  const recordPayment = useCallback(
    (input: {
      memberId: string;
      amountMinor: number;
      method: DemoPayment["method"];
      externalReference: string | null;
    }): DemoActionResult<DemoPayment> => {
      if (input.amountMinor <= 0) {
        return { ok: false, error: "Payment amount must be greater than zero." };
      }
      const payment: DemoPayment = {
        id: `pay_${Date.now()}`,
        memberId: input.memberId,
        amountMinor: input.amountMinor,
        currency: state.branch.currency,
        method: input.method,
        receivedAt: new Date().toISOString(),
        externalReference: input.externalReference?.trim() || null,
      };

      let remaining = input.amountMinor;
      const openInvoices = state.invoices
        .filter((i) => i.memberId === input.memberId && i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      const newAllocations = openInvoices.flatMap((inv) => {
        if (remaining <= 0) return [];
        const due = getInvoiceOutstandingMinor(inv.id);
        const alloc = Math.min(remaining, due);
        remaining -= alloc;
        return [
          {
            id: `al_${Date.now()}_${inv.id}`,
            paymentId: payment.id,
            invoiceId: inv.id,
            amountMinor: alloc,
            refundId: null,
            reason: null,
            createdAt: new Date().toISOString(),
          },
        ];
      });

      setState((prev) => {
        const allAllocations = [...prev.allocations, ...newAllocations];
        return {
          ...prev,
          payments: [payment, ...prev.payments],
          allocations: allAllocations,
          invoices: prev.invoices.map((inv) => {
            if (inv.status === "void") return inv;
            const net = allAllocations.filter((a) => a.invoiceId === inv.id).reduce((sum, a) => sum + a.amountMinor, 0);
            const nextStatus = net <= 0 ? "open" : net >= inv.totalMinor ? "paid" : "partially_paid";
            return { ...inv, status: nextStatus };
          }),
        };
      });

      return { ok: true, data: payment };
    },
    [state.branch.currency, state.invoices, getInvoiceOutstandingMinor],
  );

  const refundPayment = useCallback(
    (input: {
      paymentId: string;
      amountMinor: number;
      reason: string;
      deallocations: { invoiceId: string; amountMinor: number }[];
    }): DemoActionResult<void> => {
      const payment = state.payments.find((p) => p.id === input.paymentId);
      if (!payment) return { ok: false, error: "Payment not found." };
      if (!input.reason.trim()) return { ok: false, error: "Refund reason is required." };

      const refunded = getPaymentRefundedMinor(payment.id);
      const refundable = payment.amountMinor - refunded;
      if (input.amountMinor <= 0 || input.amountMinor > refundable) {
        return { ok: false, error: "Refund exceeds remaining refundable balance." };
      }

      const unallocated = getPaymentUnallocatedMinor(payment.id);
      const requiredDealloc = Math.max(0, input.amountMinor - unallocated);
      const providedDealloc = input.deallocations.reduce((s, d) => s + d.amountMinor, 0);
      if (providedDealloc !== requiredDealloc) {
        return {
          ok: false,
          error: `Deallocation total must equal exactly ${requiredDealloc} minor units.`,
        };
      }

      const refundId = `ref_${Date.now()}`;
      const negativeAllocs = input.deallocations
        .filter((d) => d.amountMinor > 0)
        .map((d) => ({
          id: `al_${Date.now()}_${d.invoiceId}`,
          paymentId: payment.id,
          invoiceId: d.invoiceId,
          amountMinor: -d.amountMinor,
          refundId,
          reason: input.reason.trim(),
          createdAt: new Date().toISOString(),
        }));

      setState((prev) => {
        const allAllocations = [...prev.allocations, ...negativeAllocs];
        return {
          ...prev,
          refunds: [
            ...prev.refunds,
            {
              id: refundId,
              paymentId: payment.id,
              amountMinor: input.amountMinor,
              reason: input.reason.trim(),
              createdAt: new Date().toISOString(),
            },
          ],
          allocations: allAllocations,
          invoices: prev.invoices.map((inv) => {
            if (inv.status === "void") return inv;
            const net = allAllocations.filter((a) => a.invoiceId === inv.id).reduce((sum, a) => sum + a.amountMinor, 0);
            const nextStatus = net <= 0 ? "open" : net >= inv.totalMinor ? "paid" : "partially_paid";
            return { ...inv, status: nextStatus };
          }),
        };
      });

      return { ok: true };
    },
    [state.payments, getPaymentRefundedMinor, getPaymentUnallocatedMinor],
  );

  const voidInvoice = useCallback(
    (invoiceId: string, reason: string): DemoActionResult<void> => {
      if (!reason.trim()) return { ok: false, error: "Void reason is required." };
      if (getInvoiceAllocatedMinor(invoiceId) !== 0) {
        return { ok: false, error: "Cannot void an invoice with positive net allocations." };
      }
      setState((prev) => ({
        ...prev,
        invoices: prev.invoices.map((inv) =>
          inv.id === invoiceId ? { ...inv, status: "void", voidReason: reason.trim() } : inv,
        ),
      }));
      return { ok: true };
    },
    [getInvoiceAllocatedMinor],
  );

  const createPlan = useCallback(
    (input: {
      name: string;
      description: string;
      durationDays: number;
      priceMinor: number;
      freezeAllowed: boolean;
      maxFreezeDays: number;
    }): DemoActionResult<DemoPlan> => {
      if (!input.name.trim() || input.durationDays <= 0 || input.priceMinor < 0) {
        return { ok: false, error: "Valid plan name, duration, and price are required." };
      }
      const planId = `pl_${Date.now()}`;
      const versionId = `pv_${Date.now()}`;
      const plan: DemoPlan = {
        id: planId,
        branchId: state.branch.id,
        name: input.name.trim(),
        description: input.description.trim(),
        active: true,
        currentVersionId: versionId,
        versions: [
          {
            id: versionId,
            planId,
            versionNo: 1,
            durationDays: input.durationDays,
            priceMinor: input.priceMinor,
            currency: state.branch.currency,
            freezeAllowed: input.freezeAllowed,
            maxFreezeDays: input.maxFreezeDays,
            effectiveFrom: state.todayGymDay,
          },
        ],
      };
      setState((prev) => ({ ...prev, plans: [...prev.plans, plan] }));
      return { ok: true, data: plan };
    },
    [state.branch.id, state.branch.currency, state.todayGymDay],
  );

  const createPlanVersion = useCallback(
    (input: {
      planId: string;
      durationDays: number;
      priceMinor: number;
      freezeAllowed: boolean;
      maxFreezeDays: number;
      effectiveFrom?: string;
    }): DemoActionResult<void> => {
      const plan = state.plans.find((p) => p.id === input.planId);
      if (!plan) return { ok: false, error: "Plan not found." };
      const versionId = `pv_${Date.now()}`;
      setState((prev) => ({
        ...prev,
        plans: prev.plans.map((p) =>
          p.id === input.planId
            ? {
                ...p,
                currentVersionId: versionId,
                versions: [
                  ...p.versions,
                  {
                    id: versionId,
                    planId: p.id,
                    versionNo: p.versions.length + 1,
                    durationDays: input.durationDays,
                    priceMinor: input.priceMinor,
                    currency: prev.branch.currency,
                    freezeAllowed: input.freezeAllowed,
                    maxFreezeDays: input.maxFreezeDays,
                    effectiveFrom: input.effectiveFrom ?? prev.todayGymDay,
                  },
                ],
              }
            : p,
        ),
      }));
      return { ok: true };
    },
    [state.plans],
  );

  const archivePlan = useCallback((planId: string): DemoActionResult<void> => {
    setState((prev) => ({
      ...prev,
      plans: prev.plans.map((p) => (p.id === planId ? { ...p, active: false } : p)),
    }));
    return { ok: true };
  }, []);

  function normalizeDemoClassDelivery(
    deliveryMode: DemoClassDeliveryMode | undefined,
    meetingUrl: string | null | undefined,
    location: string | null | undefined,
  ): DemoActionResult<{ deliveryMode: DemoClassDeliveryMode; meetingUrl: string | null; location: string | null }> {
    const mode: DemoClassDeliveryMode = deliveryMode ?? "in_person";
    const trimmedUrl = meetingUrl?.trim() || null;
    const trimmedLocation = location?.trim() || null;

    if (mode === "in_person") {
      return {
        ok: true,
        data: { deliveryMode: mode, meetingUrl: null, location: trimmedLocation },
      };
    }

    if (!trimmedUrl) {
      return { ok: false, error: "Meeting URL is required for Google Meet, Zoom, and Hybrid classes." };
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      return { ok: false, error: "Meeting URL must be a valid https:// link." };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "Meeting URL must use https://." };
    }
    const host = parsed.hostname.toLowerCase();
    if (mode === "google_meet" && host !== "meet.google.com" && !host.endsWith(".meet.google.com")) {
      return { ok: false, error: "Google Meet classes must use a meet.google.com link." };
    }
    if (
      mode === "zoom" &&
      host !== "zoom.us" &&
      !host.endsWith(".zoom.us") &&
      host !== "zoom.com" &&
      !host.endsWith(".zoom.com")
    ) {
      return { ok: false, error: "Zoom classes must use a zoom.us or zoom.com link." };
    }

    return {
      ok: true,
      data: {
        deliveryMode: mode,
        meetingUrl: trimmedUrl,
        location: mode === "hybrid" ? trimmedLocation : null,
      },
    };
  }

  const createClass = useCallback(
    (input: {
      name: string;
      trainerId: string | null;
      startsAt: string;
      endsAt: string;
      capacity: number;
      deliveryMode?: DemoClassDeliveryMode;
      meetingUrl?: string | null;
      location?: string | null;
    }): DemoActionResult<DemoClass> => {
      if (!input.name.trim() || input.capacity <= 0 || input.endsAt <= input.startsAt) {
        return { ok: false, error: "Provide valid class name, end > start, and capacity > 0." };
      }
      const normalized = normalizeDemoClassDelivery(input.deliveryMode, input.meetingUrl, input.location);
      if (!normalized.ok || !normalized.data) {
        return { ok: false, error: normalized.error };
      }
      if (input.trainerId) {
        const overlap = state.classes.find(
          (c) =>
            c.status === "scheduled" &&
            c.trainerId === input.trainerId &&
            c.startsAt < input.endsAt &&
            c.endsAt > input.startsAt,
        );
        if (overlap) {
          return { ok: false, error: `Trainer already assigned to '${overlap.name}' in this slot.` };
        }
      }
      const created: DemoClass = {
        id: `cls_${Date.now()}`,
        name: input.name.trim(),
        trainerId: input.trainerId || null,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        capacity: input.capacity,
        status: "scheduled",
        deliveryMode: normalized.data.deliveryMode,
        meetingUrl: normalized.data.meetingUrl,
        location: normalized.data.location,
      };
      setState((prev) => ({ ...prev, classes: [...prev.classes, created] }));
      return { ok: true, data: created };
    },
    [state.classes],
  );

  const updateClassDelivery = useCallback(
    (input: {
      classId: string;
      deliveryMode: DemoClassDeliveryMode;
      meetingUrl?: string | null;
      location?: string | null;
    }): DemoActionResult<DemoClass> => {
      const target = state.classes.find((c) => c.id === input.classId);
      if (!target) return { ok: false, error: "Class not found." };
      const normalized = normalizeDemoClassDelivery(input.deliveryMode, input.meetingUrl, input.location);
      if (!normalized.ok || !normalized.data) {
        return { ok: false, error: normalized.error };
      }
      const updated: DemoClass = {
        ...target,
        deliveryMode: normalized.data.deliveryMode,
        meetingUrl: normalized.data.meetingUrl,
        location: normalized.data.location,
      };
      setState((prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === input.classId ? updated : c)),
      }));
      return { ok: true, data: updated };
    },
    [state.classes],
  );

  const bookClass = useCallback(
    (classId: string, memberId: string): DemoActionResult<DemoBooking> => {
      const cls = state.classes.find((c) => c.id === classId && c.status === "scheduled");
      if (!cls) return { ok: false, error: "Class is unavailable." };
      const existing = state.bookings.find(
        (b) => b.classId === classId && b.memberId === memberId && (b.status === "booked" || b.status === "waitlisted"),
      );
      if (existing) return { ok: true, data: existing };

      const classDate = cls.startsAt.slice(0, 10);
      const hasCoverage = state.memberships.some(
        (m) =>
          m.memberId === memberId &&
          (m.status === "active" || m.status === "scheduled") &&
          m.startDate <= classDate &&
          m.endDate >= classDate,
      );
      if (!hasCoverage) {
        return { ok: false, error: "Member lacks an active/scheduled membership covering class date." };
      }

      const bookedCount = state.bookings.filter((b) => b.classId === classId && b.status === "booked").length;
      const maxWait = state.bookings
        .filter((b) => b.classId === classId && b.waitlistSeq !== null)
        .reduce((max, b) => Math.max(max, b.waitlistSeq ?? 0), 0);

      const booking: DemoBooking = {
        id: `bkg_${Date.now()}`,
        classId,
        memberId,
        status: bookedCount < cls.capacity ? "booked" : "waitlisted",
        waitlistSeq: bookedCount < cls.capacity ? null : maxWait + 1,
        skipReason: null,
        lateCancel: false,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({ ...prev, bookings: [...prev.bookings, booking] }));
      return { ok: true, data: booking };
    },
    [state.classes, state.bookings, state.memberships],
  );

  const cancelBooking = useCallback(
    (bookingId: string): DemoActionResult<void> => {
      const target = state.bookings.find((b) => b.id === bookingId);
      const cls = state.classes.find((c) => c.id === target?.classId);
      if (!target || !cls) return { ok: false, error: "Booking not found." };

      const wasBooked = target.status === "booked";
      const classDate = cls.startsAt.slice(0, 10);
      const lateCancel = new Date(cls.startsAt).getTime() - Date.now() < 2 * 60 * 60 * 1000;

      setState((prev) => {
        const updated = prev.bookings.map((b) =>
          b.id === bookingId ? { ...b, status: "cancelled" as const, lateCancel } : b,
        );

        if (!wasBooked) {
          return { ...prev, bookings: updated };
        }

        const waitlisted = updated
          .filter((b) => b.classId === cls.id && b.status === "waitlisted")
          .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));

        let promoted = false;
        const skippedIds = new Set<string>();
        let promotedId: string | null = null;

        for (const candidate of waitlisted) {
          if (promoted) break;
          const mem = prev.members.find((m) => m.id === candidate.memberId);
          const eligible =
            mem?.status !== "anonymized" &&
            prev.memberships.some(
              (m) =>
                m.memberId === candidate.memberId &&
                (m.status === "active" || m.status === "scheduled") &&
                m.startDate <= classDate &&
                m.endDate >= classDate,
            );
          if (eligible) {
            promoted = true;
            promotedId = candidate.id;
          } else {
            skippedIds.add(candidate.id);
          }
        }

        return {
          ...prev,
          bookings: updated.map((b) => {
            if (b.id === promotedId) {
              return { ...b, status: "booked", waitlistSeq: null };
            }
            if (skippedIds.has(b.id)) {
              return { ...b, status: "skipped", skipReason: "No active covering membership" };
            }
            return b;
          }),
        };
      });

      return { ok: true };
    },
    [state.bookings, state.classes],
  );

  const cancelClass = useCallback((classId: string): DemoActionResult<void> => {
    setState((prev) => ({
      ...prev,
      classes: prev.classes.map((c) => (c.id === classId ? { ...c, status: "cancelled" } : c)),
      bookings: prev.bookings.map((b) =>
        b.classId === classId && (b.status === "booked" || b.status === "waitlisted")
          ? { ...b, status: "cancelled" }
          : b,
      ),
    }));
    return { ok: true };
  }, []);

  // Consent and reminders written in this tick, read by queueReminder before React re-renders (the join flow records
  // the desk consent and queues the message in one click).
  const messagingRef = React.useRef({ consents: state.messagingConsents ?? [], reminders: state.reminders ?? [] });
  React.useEffect(() => {
    messagingRef.current = { consents: state.messagingConsents ?? [], reminders: state.reminders ?? [] };
  }, [state.messagingConsents, state.reminders]);

  const setMessagingConsent = useCallback(
    (
      memberId: string,
      consent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean; source: string },
    ): DemoActionResult<DemoMessagingConsent> => {
      if (!state.members.some((m) => m.id === memberId)) return { ok: false, error: "Member not found." };
      const row: DemoMessagingConsent = {
        memberId,
        smsOptIn: consent.smsOptIn,
        whatsappOptIn: consent.whatsappOptIn,
        emailOptIn: consent.emailOptIn,
        updatedSource: consent.source,
        updatedAt: new Date().toISOString(),
      };
      messagingRef.current = {
        ...messagingRef.current,
        consents: [...messagingRef.current.consents.filter((c) => c.memberId !== memberId), row],
      };
      setState((prev) => ({
        ...prev,
        messagingConsents: [...(prev.messagingConsents ?? []).filter((c) => c.memberId !== memberId), row],
      }));
      return { ok: true, data: row };
    },
    [state.members],
  );

  const queueReminder = useCallback(
    (input: {
      memberId: string;
      channel: DemoReminderChannel;
      templateKey: string;
      idempotencyKey: string | null;
      payload: Record<string, unknown>;
    }): DemoActionResult<DemoReminderResult> => {
      const member = state.members.find((m) => m.id === input.memberId);
      if (!member) return { ok: false, error: "Member not found." };
      if (member.status === "anonymized") return { ok: false, error: "Cannot send reminders to an anonymized member." };
      if (
        input.idempotencyKey &&
        messagingRef.current.reminders.some((r) => r.idempotencyKey === input.idempotencyKey)
      ) {
        return { ok: true, data: { deduplicated: true } };
      }
      const consent = messagingRef.current.consents.find((c) => c.memberId === member.id);
      const optedIn =
        input.channel === "sms"
          ? Boolean(consent?.smsOptIn)
          : input.channel === "whatsapp"
            ? Boolean(consent?.whatsappOptIn)
            : Boolean(consent?.emailOptIn);
      const recipient = input.channel === "email" ? (member.email ?? "") : (member.phone ?? "");
      if (!recipient) {
        return {
          ok: false,
          error: `Member does not have a ${input.channel === "email" ? "valid email address" : "phone number"} on file.`,
        };
      }
      const reminder: DemoReminder = {
        id: `rem_${Date.now()}`,
        memberId: member.id,
        channel: input.channel,
        templateKey: input.templateKey,
        recipient,
        status: optedIn ? "queued" : "skipped_opt_out",
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        createdAt: new Date().toISOString(),
      };
      messagingRef.current = { ...messagingRef.current, reminders: [reminder, ...messagingRef.current.reminders] };
      setState((prev) => ({ ...prev, reminders: [reminder, ...(prev.reminders ?? [])] }));
      return {
        ok: true,
        data: { deduplicated: false, id: reminder.id, status: reminder.status, optedIn, recipient },
      };
    },
    [state.members],
  );

  const value = useMemo<DemoContextValue>(
    () => ({
      state,
      setActiveRole,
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
      bookClass,
      cancelBooking,
      cancelClass,
      setMessagingConsent,
      queueReminder,
    }),
    [
      state,
      setActiveRole,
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
      bookClass,
      cancelBooking,
      cancelClass,
      setMessagingConsent,
      queueReminder,
    ],
  );

  return <DemoStoreContext.Provider value={value}>{children}</DemoStoreContext.Provider>;
}

/** The demo store, or null outside a DemoStoreProvider. */
export function useOptionalDemoStore() {
  return useContext(DemoStoreContext);
}

export function useDemoStore() {
  const ctx = useContext(DemoStoreContext);
  if (!ctx) {
    throw new Error("useDemoStore must be used within DemoStoreProvider.");
  }
  return ctx;
}
