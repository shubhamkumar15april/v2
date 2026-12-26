import { isDemoMode } from "@/shared/config/mode";
import { createInitialDemoState } from "../demo-fixtures";
import type { DemoState } from "../types";

export const DEMO_STORAGE_KEY = "forge.demo.state.v1";

export const EMPTY_SERVER_STATE: DemoState = {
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

export function loadInitialDemoState(): DemoState {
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
