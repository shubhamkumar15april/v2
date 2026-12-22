import { describe, expect, it } from "vitest";
import {
  ADD_MEMBER_STEPS,
  EMPTY_PAYMENT,
  amountDueMinor,
  amountNowMinor,
  invoiceTotalMinor,
  membershipProblem,
  nextStep,
  paymentProblem,
  paymentSummary,
  previousStep,
  type MembershipDraft,
  type PlanOption,
} from "@/modules/members/screens/join/add-member-model";

const plan: PlanOption = {
  planName: "Monthly",
  versionId: "pv_1",
  durationDays: 30,
  priceMinor: 150000,
  currency: "INR",
};
const enroll: MembershipDraft = {
  choice: "enroll",
  planVersionId: "pv_1",
  startDate: "2026-12-22",
  trainerId: "",
  discountMinor: 0,
  discountReason: "",
};
const money = (minor: number) => `₹${minor / 100}`;

describe("Add member flow model (docs/architecture/member-onboarding.md)", () => {
  it("has the five steps in order", () => {
    expect(ADD_MEMBER_STEPS.map((s) => s.label)).toEqual([
      "Member details",
      "Membership",
      "Payment",
      "Review",
      "Complete",
    ]);
  });

  it("skips Payment for a profile without enrollment, both forwards and back", () => {
    expect(nextStep("details", "enroll")).toBe("membership");
    expect(nextStep("membership", "enroll")).toBe("payment");
    expect(nextStep("membership", "profile")).toBe("review");
    expect(nextStep("review", "profile")).toBe("complete");
    expect(previousStep("review", "enroll")).toBe("payment");
    expect(previousStep("review", "profile")).toBe("membership");
    expect(previousStep("details", "enroll")).toBeNull();
    expect(previousStep("complete", "enroll")).toBeNull();
  });

  it("charges the plan price less the discount, and splits it into now and still due", () => {
    const total = invoiceTotalMinor(plan, 20000);
    expect(total).toBe(130000);
    expect(invoiceTotalMinor(null, 0)).toBe(0);
    expect(amountNowMinor(EMPTY_PAYMENT, total)).toBe(130000);
    expect(amountDueMinor(EMPTY_PAYMENT, total)).toBe(0);
    const partial = { ...EMPTY_PAYMENT, choice: "partial" as const, partialMinor: 50000 };
    expect(amountNowMinor(partial, total)).toBe(50000);
    expect(amountDueMinor(partial, total)).toBe(80000);
    const later = { ...EMPTY_PAYMENT, choice: "later" as const, partialMinor: 50000 };
    expect(amountNowMinor(later, total)).toBe(0);
    expect(amountDueMinor(later, total)).toBe(total);
  });

  it("accepts a partial payment only above zero and below the total", () => {
    const partial = (partialMinor: number) => ({ ...EMPTY_PAYMENT, choice: "partial" as const, partialMinor });
    expect(paymentProblem(partial(0), 150000)).toBe("Enter the amount received.");
    expect(paymentProblem(partial(Number.NaN), 150000)).toBe("Enter the amount received.");
    expect(paymentProblem(partial(150000), 150000)).toBe("A partial payment is less than the invoice total.");
    expect(paymentProblem(partial(149999), 150000)).toBeNull();
    expect(paymentProblem(EMPTY_PAYMENT, 150000)).toBeNull();
    expect(paymentProblem({ ...EMPTY_PAYMENT, choice: "later" }, 150000)).toBeNull();
  });

  it("checks the membership only when enrolling", () => {
    expect(membershipProblem({ ...enroll, choice: "profile" }, null)).toBeNull();
    expect(membershipProblem(enroll, null)).toBe("Create or select an active membership plan first.");
    expect(membershipProblem({ ...enroll, startDate: "" }, plan)).toBe("Choose the start date.");
    expect(membershipProblem({ ...enroll, discountMinor: 150001 }, plan)).toBe(
      "The discount cannot exceed the plan price.",
    );
    expect(membershipProblem({ ...enroll, discountMinor: 100 }, plan)).toBe("Enter a reason for the discount.");
    expect(membershipProblem({ ...enroll, discountMinor: 100, discountReason: "Festive offer" }, plan)).toBeNull();
  });

  it("describes the payment arrangement for Review", () => {
    expect(paymentSummary({ ...EMPTY_PAYMENT, reference: " UTR9 " }, 150000, money)).toEqual({
      title: "Full payment",
      detail: "₹1500 by UPI · ref UTR9.",
    });
    expect(paymentSummary({ ...EMPTY_PAYMENT, choice: "partial", partialMinor: 50000 }, 150000, money)).toEqual({
      title: "Partial payment",
      detail: "₹500 now by UPI; ₹1000 stays due.",
    });
    expect(paymentSummary({ ...EMPTY_PAYMENT, choice: "later" }, 150000, money)).toEqual({
      title: "Pay later",
      detail: "₹1500 stays due on the invoice.",
    });
  });
});
