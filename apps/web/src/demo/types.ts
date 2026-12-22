export type Role = "owner" | "manager" | "reception" | "trainer" | "member";

export type DerivedMemberStatus = "active" | "frozen" | "scheduled" | "expired" | "none" | "anonymized";

export interface DemoBranch {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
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
  status: "active" | "anonymized";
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
  lines: DemoInvoiceLine[];
}

export interface DemoPayment {
  id: string;
  memberId: string;
  amountMinor: number;
  currency: string;
  method: "cash" | "card_manual" | "bank_transfer" | "upi_manual" | "other";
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
  status: "booked" | "waitlisted" | "skipped" | "cancelled";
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
