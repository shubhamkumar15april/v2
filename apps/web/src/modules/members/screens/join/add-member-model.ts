// The Add member flow: one workflow from the person's details to a saved member, with or without a plan.
// Member details → Membership → Payment → Review → Complete. Nothing is saved before Review; the Review step creates
// the member, membership and invoice in one call (POST /enrollments with `member`) and then records any payment.

export type AddMemberStepId = "details" | "membership" | "payment" | "review" | "complete";

export const ADD_MEMBER_STEPS: readonly { id: AddMemberStepId; label: string }[] = [
  { id: "details", label: "Member details" },
  { id: "membership", label: "Membership" },
  { id: "payment", label: "Payment" },
  { id: "review", label: "Review" },
  { id: "complete", label: "Complete" },
];

/** Enroll now, or save the profile and enroll later from it. An existing member always enrolls. */
export type MembershipChoice = "enroll" | "profile";

/**
 * How the fee is settled. Every desk role (owner, manager, reception) may choose `later`; decided 2026-12-22,
 * recorded in docs/architecture/member-onboarding.md.
 */
export type PaymentChoice = "full" | "partial" | "later";

export type PaymentMethod = "upi_manual" | "cash" | "card_manual" | "bank_transfer" | "other";

export const PAYMENT_METHODS: readonly { id: PaymentMethod; label: string }[] = [
  { id: "upi_manual", label: "UPI" },
  { id: "cash", label: "Cash" },
  { id: "card_manual", label: "Card (POS)" },
  { id: "bank_transfer", label: "Bank transfer" },
  { id: "other", label: "Other" },
];

export interface PlanOption {
  planName: string;
  versionId: string;
  durationDays: number;
  priceMinor: number;
  currency: string;
}

export interface MembershipDraft {
  choice: MembershipChoice;
  planVersionId: string;
  startDate: string;
  trainerId: string;
  /** Management only (WF-22); 0 for everyone else. */
  discountMinor: number;
  discountReason: string;
}

export interface PaymentDraft {
  choice: PaymentChoice;
  /** The amount typed for a partial payment, in minor units. Full payment always takes the invoice total. */
  partialMinor: number;
  method: PaymentMethod;
  reference: string;
}

export const EMPTY_PAYMENT: PaymentDraft = { choice: "full", partialMinor: 0, method: "upi_manual", reference: "" };

/** The step after `step`. A profile without a plan has no payment to arrange, so it goes straight to Review. */
export function nextStep(step: AddMemberStepId, choice: MembershipChoice): AddMemberStepId {
  if (step === "details") return "membership";
  if (step === "membership") return choice === "enroll" ? "payment" : "review";
  if (step === "payment") return "review";
  return "complete";
}

/** The step Back returns to, or null on the first step and after the member is saved. */
export function previousStep(step: AddMemberStepId, choice: MembershipChoice): AddMemberStepId | null {
  if (step === "membership") return "details";
  if (step === "payment") return "membership";
  if (step === "review") return choice === "enroll" ? "payment" : "membership";
  return null;
}

export function stepLabel(step: AddMemberStepId): string {
  return ADD_MEMBER_STEPS.find((s) => s.id === step)?.label ?? "";
}

/** The plan's price less any discount: the invoice total. */
export function invoiceTotalMinor(plan: PlanOption | null, discountMinor: number): number {
  if (!plan) return 0;
  return Math.max(0, plan.priceMinor - Math.max(0, discountMinor));
}

/** What is collected now: the whole total, the partial amount, or nothing. */
export function amountNowMinor(payment: PaymentDraft, totalMinor: number): number {
  if (payment.choice === "full") return totalMinor;
  if (payment.choice === "partial") return payment.partialMinor;
  return 0;
}

/** What stays due on the new invoice after the payment arranged here. */
export function amountDueMinor(payment: PaymentDraft, totalMinor: number): number {
  return Math.max(0, totalMinor - amountNowMinor(payment, totalMinor));
}

/** Checks the Payment step; null when it can continue. */
export function paymentProblem(payment: PaymentDraft, totalMinor: number): string | null {
  if (payment.choice !== "partial") return null;
  if (!Number.isFinite(payment.partialMinor) || payment.partialMinor <= 0) return "Enter the amount received.";
  if (payment.partialMinor >= totalMinor) return "A partial payment is less than the invoice total.";
  return null;
}

/** Checks the Membership step; null when it can continue. */
export function membershipProblem(draft: MembershipDraft, plan: PlanOption | null): string | null {
  if (draft.choice !== "enroll") return null;
  if (!plan) return "Create or select an active membership plan first.";
  if (!draft.startDate) return "Choose the start date.";
  if (draft.discountMinor > plan.priceMinor) return "The discount cannot exceed the plan price.";
  if (draft.discountMinor > 0 && !draft.discountReason.trim()) return "Enter a reason for the discount.";
  return null;
}

/** "Partial payment" in the plain words the Review step uses. */
export function paymentSummary(
  payment: PaymentDraft,
  totalMinor: number,
  money: (minor: number) => string,
): { title: string; detail: string } {
  const method = PAYMENT_METHODS.find((m) => m.id === payment.method)?.label ?? payment.method;
  const reference = payment.reference.trim() ? ` · ref ${payment.reference.trim()}` : "";
  if (payment.choice === "later") {
    return { title: "Pay later", detail: `${money(totalMinor)} stays due on the invoice.` };
  }
  if (payment.choice === "partial") {
    const due = amountDueMinor(payment, totalMinor);
    return {
      title: "Partial payment",
      detail: `${money(payment.partialMinor)} now by ${method}${reference}; ${money(due)} stays due.`,
    };
  }
  return { title: "Full payment", detail: `${money(totalMinor)} by ${method}${reference}.` };
}
