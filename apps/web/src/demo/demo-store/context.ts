import { createContext, useContext } from "react";
import type { PersonDetails } from "@/shared/lib/person-details";
import type { DemoStep } from "../demo-desk";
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
} from "../types";

export interface DemoActionResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface DemoContextValue {
  state: DemoState;
  /** Runs a step from demo-desk.ts or demo-counter.ts and keeps its result. */
  apply: <T>(step: (state: DemoState) => DemoStep<T>) => DemoActionResult<T>;
  setActiveRole: (role: Role) => void;
  /** What the demo role may do, from the same catalogue as the live app (permissions.json). */
  permissions: readonly string[];
  roleName: string;
  /** Settings › Branch & policies: the invoice address and UPI payee (same rules as PATCH /settings). */
  updateBranchProfile: (profile: { address: string; upiVpa: string; upiPayeeName: string }) => DemoActionResult<void>;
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
    details?: PersonDetails;
  }) => DemoActionResult<DemoMember>;
  enrollMember: (input: {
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
  cancelMembership: (membershipId: string, reason: string) => DemoActionResult<void>;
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
  /** PATCH /classes/{id} with `trainerId`; null takes the trainer off. */
  assignClassTrainer: (classId: string, trainerId: string | null) => DemoActionResult<void>;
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

export const DemoStoreContext = createContext<DemoContextValue | null>(null);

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
