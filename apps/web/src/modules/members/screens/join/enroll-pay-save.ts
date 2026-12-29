// Saves what Enroll and pay collected. On the server that is one POST /enrollments (member, membership and invoice in
// one transaction) and then the payment; a lead is converted first, which makes or links its member.
import { convertLeadToMember } from "@/modules/leads";
import { recordPayment, type PaymentFormValues, type PaymentMethod } from "@/modules/billing";
import { enrollMember } from "@/modules/memberships";
import { isWaiting, waitingText } from "@/shared/api/approvals";
import { ApiProblemError, type ApiFetch } from "@/shared/auth/session-context";
import { detailsFromDraft, hasDetails } from "@/shared/lib/person-details";
import type { useDemoStore } from "@/demo/demo-store";
import { createMember } from "../../api/members";
import type { MemberDraft } from "./enroll-pay-model";

export type SavePerson =
  | { kind: "new"; details: MemberDraft }
  | { kind: "existing"; memberId: string; memberCode: string }
  | { kind: "lead"; leadId: string; email: string; confirmExistingMemberId: string | null };

export interface SaveRequest {
  person: SavePerson;
  displayName: string;
  /** Null saves the member without a plan. */
  plan: {
    versionId: string;
    startDate: string;
    trainerId: string;
    discountMinor: number;
    discountReason: string;
  } | null;
  /** What the desk received with the enrollment. Null, or 0, leaves the invoice due (also for Pay now, which follows). */
  payment: { amountMinor: number; method: PaymentMethod; reference: string } | null;
}

/** What was saved, for the Done step. */
export interface Outcome {
  memberId: string;
  memberCode: string;
  displayName: string;
  membership: { id: string; startDate: string; endDate: string } | null;
  invoice: { id: string; number: string; totalMinor: number; currency: string } | null;
  paymentId: string;
  paidMinor: number;
  /** The member and invoice are saved but the payment was not: Done offers to collect it. */
  paymentError: string | null;
  /** The member is saved, but the plan waits for a second person because of its discount. */
  waiting?: string;
  /** The desk left while the invoice's online payment link still waits. */
  linkOpen?: boolean;
}

export type SaveResult = { ok: true; outcome: Outcome } | { ok: false; error: string };

function memberInput(details: MemberDraft) {
  return {
    firstName: details.firstName.trim(),
    lastName: details.lastName.trim(),
    phone: details.phone.trim() || null,
    email: details.email.trim() || null,
    notes: details.notes.trim() || null,
    ...(hasDetails(details.more) ? { details: detailsFromDraft(details.more) } : {}),
  };
}

function serverMemberInput(details: MemberDraft) {
  return {
    ...memberInput(details),
    legacyReference: null,
    allowDuplicatePhone: details.allowDuplicatePhone,
    duplicatePhoneReason: details.allowDuplicatePhone ? details.duplicatePhoneReason.trim() : null,
  };
}

function discountInput(plan: NonNullable<SaveRequest["plan"]>) {
  return plan.discountMinor > 0
    ? { discountMinor: plan.discountMinor, discountReason: plan.discountReason.trim() }
    : {};
}

function profileOutcome(memberId: string, memberCode: string, displayName: string) {
  const outcome: Outcome = {
    memberId,
    memberCode,
    displayName,
    membership: null,
    invoice: null,
    paymentId: "",
    paidMinor: 0,
    paymentError: null,
  };
  return { ok: true as const, outcome };
}

/** Records a payment on the invoice just saved, when Pay now was given up for another method. */
export async function collectOnServer(
  apiFetch: ApiFetch,
  outcome: Outcome,
  values: PaymentFormValues,
): Promise<{ paymentId: string } | { error: string }> {
  if (!outcome.invoice) return { error: "There is no invoice to pay." };
  try {
    const paid = await recordPayment(apiFetch, {
      memberId: outcome.memberId,
      amountMinor: values.amountMinor,
      currency: outcome.invoice.currency,
      method: values.method,
      externalReference: values.externalReference,
      allocations: [
        { invoiceId: outcome.invoice.id, amountMinor: Math.min(values.amountMinor, outcome.invoice.totalMinor) },
      ],
    });
    return { paymentId: paid.payment.id };
  } catch (err) {
    return { error: err instanceof ApiProblemError ? err.message : "The payment was not recorded." };
  }
}

export async function saveOnServer(apiFetch: ApiFetch, request: SaveRequest): Promise<SaveResult> {
  const { person, displayName, plan, payment } = request;
  let leadMemberId: string | null = null;
  try {
    if (person.kind === "lead") {
      leadMemberId = await convertLeadToMember(apiFetch, person.leadId, {
        email: person.email.trim(),
        confirmExistingMemberId: person.confirmExistingMemberId,
      });
    }
    if (!plan) {
      if (person.kind === "new") {
        const saved = await createMember(apiFetch, serverMemberInput(person.details));
        return profileOutcome(saved.id, saved.memberCode ?? "", displayName);
      }
      return person.kind === "existing"
        ? profileOutcome(person.memberId, person.memberCode, displayName)
        : profileOutcome(leadMemberId ?? "", "", displayName);
    }

    const data = await enrollMember(apiFetch, {
      memberId: person.kind === "existing" ? person.memberId : leadMemberId,
      member: person.kind === "new" ? serverMemberInput(person.details) : null,
      planVersionId: plan.versionId,
      startDate: plan.startDate,
      trainerId: plan.trainerId || null,
      ...discountInput(plan),
    });
    if (isWaiting(data)) {
      const memberId = data.member?.id ?? data.approval.memberId ?? "";
      const saved = profileOutcome(memberId, data.member?.memberCode ?? "", displayName);
      const unpaid = payment && payment.amountMinor > 0 ? " No payment was recorded: take it once it is approved." : "";
      return { ...saved, outcome: { ...saved.outcome, waiting: waitingText(data.approval) + unpaid } };
    }
    const outcome: Outcome = {
      memberId: data.member.id,
      memberCode: data.member.memberCode,
      displayName,
      membership: { id: data.membership.id, startDate: data.membership.startDate, endDate: data.membership.endDate },
      invoice: {
        id: data.invoice.id,
        number: data.invoice.number,
        totalMinor: Number(data.invoice.totalMinor),
        currency: data.invoice.currency,
      },
      paymentId: "",
      paidMinor: 0,
      paymentError: null,
    };
    if (payment && payment.amountMinor > 0) {
      try {
        const paid = await recordPayment(apiFetch, {
          memberId: data.member.id,
          amountMinor: payment.amountMinor,
          currency: data.invoice.currency,
          method: payment.method,
          externalReference: payment.reference.trim() || null,
          allocations: [{ invoiceId: data.invoice.id, amountMinor: payment.amountMinor }],
        });
        outcome.paymentId = paid.payment.id;
        outcome.paidMinor = payment.amountMinor;
      } catch (err) {
        outcome.paymentError = err instanceof ApiProblemError ? err.message : "The payment was not recorded.";
      }
    }
    return { ok: true, outcome };
  } catch (err) {
    const reason = err instanceof ApiProblemError ? err.message : null;
    // Converting the lead and enrolling are two calls. Saving again is safe: a converted lead keeps its member.
    if (leadMemberId) {
      return {
        ok: false,
        error: `${displayName} is now a member, but the plan was not saved${reason ? `: ${reason}` : "."} Save again to add it.`,
      };
    }
    return { ok: false, error: reason ?? "Saving failed. Nothing was saved; try again." };
  }
}

type DemoStore = Pick<ReturnType<typeof useDemoStore>, "createMember" | "enrollMember">;

/** The demo has no leads, so its people are new or existing members. */
export function saveInDemo(store: DemoStore, request: SaveRequest): SaveResult {
  const { person, displayName, plan, payment } = request;
  if (person.kind === "lead") return { ok: false, error: "Leads are not part of the demo." };
  if (!plan) {
    if (person.kind === "existing") return profileOutcome(person.memberId, person.memberCode, displayName);
    const res = store.createMember(memberInput(person.details));
    if (!res.ok || !res.data) return { ok: false, error: res.error ?? "Failed to create member." };
    return profileOutcome(res.data.id, res.data.memberCode, displayName);
  }
  const res = store.enrollMember({
    memberId: person.kind === "existing" ? person.memberId : null,
    newMember: person.kind === "new" ? memberInput(person.details) : undefined,
    planVersionId: plan.versionId,
    startDate: plan.startDate,
    trainerId: plan.trainerId || null,
    ...discountInput(plan),
    payment:
      payment && payment.amountMinor > 0
        ? {
            amountMinor: payment.amountMinor,
            method: payment.method,
            externalReference: payment.reference.trim() || null,
          }
        : null,
  });
  if (!res.ok || !res.data) return { ok: false, error: res.error ?? "Enrollment failed." };
  const { member, membership, invoice, payment: paid } = res.data;
  return {
    ok: true,
    outcome: {
      memberId: member.id,
      memberCode: member.memberCode,
      displayName: `${member.firstName} ${member.lastName}`.trim(),
      membership: { id: membership.id, startDate: membership.startDate, endDate: membership.endDate },
      invoice: {
        id: invoice.id,
        number: invoice.number,
        totalMinor: invoice.totalMinor,
        currency: invoice.currency,
      },
      paymentId: paid?.id ?? "",
      paidMinor: paid?.amountMinor ?? 0,
      paymentError: null,
    },
  };
}
