import type { ReactNode } from "react";
import type { DemoActionResult, DemoContextValue } from "@/demo/demo-store/context";
import type { DemoState } from "@/demo/types";

// The live app gets this file wherever the code says `@/demo/demo-store` (next.config.ts), so the demo's records and
// actions are not in it. Screens shared with the demo find no records here, and actions that change nothing.

const EMPTY_STATE: DemoState = {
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

const off = (): DemoActionResult<never> => ({
  ok: false,
  error: "Not available.",
});
const zero = () => 0;
const nothing = () => null;
const ignore = () => {};

export const NO_DEMO_STORE: DemoContextValue = {
  state: EMPTY_STATE,
  permissions: [],
  roleName: "",
  setActiveRole: ignore,
  resetDemo: ignore,
  getDerivedMemberStatus: () => "none",
  getMemberActiveMembership: nothing,
  getCurrentTrainerForMember: nothing,
  getMemberOutstandingMinor: zero,
  getMemberUnallocatedMinor: zero,
  getInvoiceAllocatedMinor: zero,
  getInvoiceOutstandingMinor: zero,
  getPaymentAllocatedMinor: zero,
  getPaymentRefundedMinor: zero,
  getPaymentUnallocatedMinor: zero,
  apply: off,
  updateBranchProfile: off,
  createMember: off,
  enrollMember: off,
  freezeMembership: off,
  resumeMembership: off,
  cancelMembership: off,
  renewMembership: off,
  assignTrainer: off,
  checkInMember: off,
  recordPayment: off,
  refundPayment: off,
  voidInvoice: off,
  createPlan: off,
  createPlanVersion: off,
  archivePlan: off,
  createClass: off,
  updateClassDelivery: off,
  assignClassTrainer: off,
  bookClass: off,
  cancelBooking: off,
  cancelClass: off,
  setMessagingConsent: off,
  queueReminder: off,
};

export const useDemoStore = () => NO_DEMO_STORE;
export const useOptionalDemoStore = (): DemoContextValue | null => null;
export function DemoStoreProvider({ children }: { children: ReactNode }) {
  return children;
}
