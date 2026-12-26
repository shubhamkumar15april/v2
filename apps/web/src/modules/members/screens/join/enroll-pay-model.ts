// Enroll and pay: one flow for a new member, an existing member or a lead. Member → Plan → Payment → Done.
// Nothing is saved until the desk presses a Save button. "Save member only" on Member and "Save, pay later" on
// Plan finish early; Save on Payment stores the member, membership, invoice and payment (enroll-pay-save.ts).

import { CHOOSE_MANUAL_METHOD, type PaymentPick } from "@/modules/billing";
import { EMPTY_PERSON_DETAILS, personDetailsProblem, type PersonDetailsDraft } from "@/shared/lib/person-details";

export type EnrollStepId = "person" | "plan" | "payment" | "done";

export const ENROLL_STEPS: readonly { id: EnrollStepId; label: string }[] = [
  { id: "person", label: "Member" },
  { id: "plan", label: "Plan" },
  { id: "payment", label: "Payment" },
  { id: "done", label: "Invoice & done" },
];

/** Who is being enrolled. `search` until the desk finds someone or adds a new member. */
export type PersonKind = "search" | "new" | "existing" | "lead";

/** Digits typed with spaces, dashes or a plus: a phone number rather than a name or member code. */
const looksLikePhone = (typed: string) => /^\+?[\d\s()-]+$/.test(typed) && typed.replace(/\D/g, "").length >= 4;

/** What to search for: the last ten digits of a phone, otherwise the text; empty until there is enough to look for. */
export function personSearchTerm(query: string): string {
  const typed = query.trim();
  if (looksLikePhone(typed)) return typed.replace(/\D/g, "").slice(-10);
  return typed.length >= 2 ? typed : "";
}

/** The new member fields a search fills in, so nobody types the name or number twice. */
export function detailsFromSearch(query: string): Partial<MemberDraft> {
  const typed = query.trim();
  if (looksLikePhone(typed)) return { phone: typed };
  if (typed.includes("@")) return { email: typed };
  if (!typed || /\d/.test(typed)) return {};
  const [firstName = "", ...rest] = typed.split(/\s+/);
  return rest.length > 0 ? { firstName, lastName: rest.join(" ") } : { firstName };
}

/**
 * How the fee is settled. Every desk role (owner, manager, reception) may choose `later`; decided 2026-12-22,
 * recorded in docs/architecture/member-onboarding.md.
 */
export type PaymentChoice = "full" | "partial" | "later";

/** A new member's details, as typed. */
export interface MemberDraft {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  notes: string;
  /** Date of birth, relative, emergency contact and so on; all optional. */
  more: PersonDetailsDraft;
  /** Owner only: two members may share this phone, for the reason given. */
  allowDuplicatePhone: boolean;
  duplicatePhoneReason: string;
}

export const EMPTY_MEMBER: MemberDraft = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  notes: "",
  more: EMPTY_PERSON_DETAILS,
  allowDuplicatePhone: false,
  duplicatePhoneReason: "",
};

export interface PlanOption {
  planName: string;
  versionId: string;
  durationDays: number;
  priceMinor: number;
  currency: string;
}

export interface PlanDraft {
  planVersionId: string;
  startDate: string;
  trainerId: string;
  /** Management only (WF-22); 0 for everyone else. */
  discountMinor: number;
  discountReason: string;
}

export interface PaymentDraft {
  choice: PaymentChoice;
  /** The amount typed for a partial payment, in minor units. */
  partialMinor: number;
  /** Pay now unless the desk says the member paid another way; "manual" until it says how. */
  method: PaymentPick;
  reference: string;
}

export const EMPTY_PAYMENT: PaymentDraft = { choice: "full", partialMinor: 0, method: "razorpay", reference: "" };

export function nextStep(step: EnrollStepId): EnrollStepId {
  if (step === "person") return "plan";
  if (step === "plan") return "payment";
  return "done";
}

/** The step Back returns to, or null on the first step and after saving. */
export function previousStep(step: EnrollStepId): EnrollStepId | null {
  if (step === "plan") return "person";
  if (step === "payment") return "plan";
  return null;
}

export function stepLabel(step: EnrollStepId): string {
  return ENROLL_STEPS.find((s) => s.id === step)?.label ?? "";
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

/** Checks a new member's details; null when they are complete. */
export function memberProblem(draft: MemberDraft, today: string): string | null {
  if (!draft.phone.trim() || !draft.email.trim()) return "Mobile number and email are required.";
  if (!draft.firstName.trim() || !draft.lastName.trim()) return "First and last name cannot be blank.";
  if (draft.allowDuplicatePhone && !draft.duplicatePhoneReason.trim()) return "Enter why the phone number is shared.";
  return personDetailsProblem(draft.more, today);
}

/** Checks the Payment step; null when it can be saved. */
export function paymentProblem(payment: PaymentDraft, totalMinor: number, onlineReady: boolean): string | null {
  if (payment.choice === "later") return null;
  if (payment.method === "razorpay" && !onlineReady) {
    return "Connect Razorpay first, or choose another payment method.";
  }
  if (payment.method === "manual") return CHOOSE_MANUAL_METHOD;
  if (payment.choice !== "partial") return null;
  if (!Number.isFinite(payment.partialMinor) || payment.partialMinor <= 0) return "Enter the amount received.";
  if (payment.partialMinor >= totalMinor) return "A partial payment is less than the invoice total.";
  return null;
}

/** Checks the Plan step; null when it can continue. */
export function planProblem(draft: PlanDraft, plan: PlanOption | null): string | null {
  if (!plan) return "Create or select an active membership plan first.";
  if (!draft.startDate) return "Choose the start date.";
  if (draft.discountMinor > plan.priceMinor) return "The discount cannot exceed the plan price.";
  if (draft.discountMinor > 0 && !draft.discountReason.trim()) return "Enter a reason for the discount.";
  return null;
}

/** The final button says what it will do: "Pay now ₹1,500", "Save and collect ₹1,500" or "Save, pay later". */
export function saveLabel(payment: PaymentDraft, totalMinor: number, money: (minor: number) => string): string {
  const now = amountNowMinor(payment, totalMinor);
  if (payment.choice === "later") return "Save, pay later";
  if (!Number.isFinite(now) || now <= 0) return "Save";
  return payment.method === "razorpay" ? `Pay now ${money(now)}` : `Save and collect ${money(now)}`;
}
