import type { PersonDetails } from "@/shared/lib/person-details";
import type { components } from "@/generated/api-schema";

export type Role = "org_head" | "owner" | "manager" | "reception" | "trainer" | "member";

export type DerivedMemberStatus = "active" | "frozen" | "scheduled" | "expired" | "none" | "inactive" | "anonymized";

export interface DemoBranch {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  /** Invoice profile, as GET /branches returns it; unset in the fixtures. */
  address?: string | null;
  upiVpa?: string | null;
  upiPayeeName?: string | null;
}

export interface DemoMember {
  id: string;
  branchId: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** The optional "More details"; absent when none were given. */
  details?: PersonDetails | null;
  /** `inactive`: the member has left the gym (WF-04). */
  status: "active" | "inactive" | "anonymized";
  createdAt: string;
}

export interface DemoTrainer {
  id: string;
  branchId: string;
  name: string;
  specialty: string;
  phone: string;
  email: string;
  status: "active" | "inactive";
  availability: { id: string; startsAt: string; endsAt: string }[];
}

export interface DemoTrainerAssignment {
  id: string;
  memberId: string;
  trainerId: string;
  assignedFrom: string;
  assignedTo: string | null;
}

export interface DemoPlanVersion {
  id: string;
  planId: string;
  versionNo: number;
  durationDays: number;
  priceMinor: number;
  currency: string;
  freezeAllowed: boolean;
  maxFreezeDays: number;
  effectiveFrom: string;
}

export interface DemoPlan {
  id: string;
  branchId: string;
  name: string;
  description: string;
  active: boolean;
  currentVersionId: string;
  versions: DemoPlanVersion[];
}

export interface DemoMembership {
  id: string;
  memberId: string;
  planVersionId: string;
  previousMembershipId: string | null;
  startDate: string;
  endDate: string;
  status: "scheduled" | "active" | "frozen" | "cancelled" | "expired";
  cancelEffectiveDate: string | null;
  priceMinor: number;
  currency: string;
  /** Renews itself (WF-18). Optional for older saved sessions. */
  autoRenew?: boolean;
}

export interface DemoMembershipEvent {
  id: string;
  membershipId: string;
  type: string;
  occurredOn: string;
  detail: string;
  createdAt: string;
}

export interface DemoFreeze {
  id: string;
  membershipId: string;
  startDate: string;
  plannedResumeDate: string;
  remainingDays: number;
  resumedOn: string | null;
  newEndDate: string | null;
  status: "scheduled" | "active" | "resumed" | "cancelled";
  reason: string;
}

export interface DemoInvoiceLine {
  id: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

export interface DemoInvoice {
  id: string;
  memberId: string;
  membershipId: string | null;
  number: string;
  issueDate: string;
  dueDate: string;
  status: "open" | "partially_paid" | "paid" | "void";
  totalMinor: number;
  currency: string;
  voidReason: string | null;
  /** The names and address it was issued with, as GET /invoices/{id} `issuedAs`; the fixtures have none. */
  issuedAs?: { memberName: string | null; branchName: string; branchAddress: string | null };
  lines: DemoInvoiceLine[];
  /** A membership discount, as GET /invoices/{id} `discount` reports it from the membership event. */
  discount?: { listPriceMinor: number; discountMinor: number; reason: string | null } | null;
}

export interface DemoPayment {
  id: string;
  memberId: string;
  amountMinor: number;
  currency: string;
  method: "razorpay" | "cash" | "card_manual" | "bank_transfer" | "upi_manual" | "other";
  receivedAt: string;
  externalReference: string | null;
}

export interface DemoPaymentAllocation {
  id: string;
  paymentId: string;
  invoiceId: string;
  amountMinor: number;
  refundId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface DemoRefund {
  id: string;
  paymentId: string;
  amountMinor: number;
  reason: string;
  createdAt: string;
}

export interface DemoAttendance {
  id: string;
  memberId: string;
  checkedInAt: string;
  gymDay: string;
  source: "desk" | "manual_override";
  overrideReason: string | null;
}

export type DemoClassDeliveryMode = "in_person" | "google_meet" | "zoom" | "hybrid";

export interface DemoClass {
  id: string;
  name: string;
  trainerId: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  status: "scheduled" | "cancelled";
  deliveryMode: DemoClassDeliveryMode;
  meetingUrl: string | null;
  location: string | null;
}

export interface DemoBooking {
  id: string;
  classId: string;
  memberId: string;
  status: "booked" | "waitlisted" | "skipped" | "cancelled" | "attended" | "no_show";
  waitlistSeq: number | null;
  skipReason: string | null;
  lateCancel: boolean;
  createdAt: string;
}

export interface DemoState {
  todayGymDay: string;
  activeRole: Role;
  branch: DemoBranch;
  members: DemoMember[];
  trainers: DemoTrainer[];
  trainerAssignments: DemoTrainerAssignment[];
  plans: DemoPlan[];
  memberships: DemoMembership[];
  membershipEvents: DemoMembershipEvent[];
  freezes: DemoFreeze[];
  invoices: DemoInvoice[];
  payments: DemoPayment[];
  allocations: DemoPaymentAllocation[];
  refunds: DemoRefund[];
  attendance: DemoAttendance[];
  classes: DemoClass[];
  bookings: DemoBooking[];
  invoiceSeq: number;
  memberSeq: number;
  /** Messaging consent per member (optional: sessions saved before it existed have none). */
  messagingConsents?: DemoMessagingConsent[];
  /** Queued member messages (POST /integrations/reminders in demo). Optional for older saved sessions. */
  reminders?: DemoReminder[];
  /** Counter sales: products and the cash desk. Unset until first used. */
  counter?: DemoCounter;
}

export interface DemoCounter {
  items: components["schemas"]["InventoryItemDto"][];
  current: components["schemas"]["CashSessionDto"] | null;
  recent: components["schemas"]["CashSessionDto"][];
}

export interface DemoMessagingConsent {
  memberId: string;
  smsOptIn: boolean;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  updatedSource: string;
  updatedAt: string;
}

export type DemoReminderChannel = "sms" | "whatsapp" | "email";

export interface DemoReminder {
  id: string;
  memberId: string;
  channel: DemoReminderChannel;
  templateKey: string;
  recipient: string;
  status: "queued" | "skipped_opt_out";
  payload: Record<string, unknown>;
  idempotencyKey: string | null;
  createdAt: string;
}
