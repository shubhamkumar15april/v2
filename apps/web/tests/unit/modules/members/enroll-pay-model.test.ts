import { describe, expect, it } from "vitest";
import {
  detailsFromSearch,
  personSearchTerm,
  EMPTY_MEMBER,
  EMPTY_PAYMENT,
  ENROLL_STEPS,
  amountDueMinor,
  amountNowMinor,
  invoiceTotalMinor,
  memberProblem,
  nextStep,
  paymentProblem,
  planProblem,
  previousStep,
  saveLabel,
  type PlanDraft,
  type PlanOption,
} from "@/modules/members/screens/join/enroll-pay-model";

const plan: PlanOption = {
  planName: "Monthly",
  versionId: "pv_1",
  durationDays: 30,
  priceMinor: 150000,
  currency: "INR",
};
const enroll: PlanDraft = {
  planVersionId: "pv_1",
  startDate: "2026-12-22",
  trainerId: "",
  discountMinor: 0,
  discountReason: "",
};
const money = (minor: number) => `₹${minor / 100}`;

describe("Enroll and pay model (docs/architecture/member-onboarding.md)", () => {
  it("has three steps and Done", () => {
    expect(ENROLL_STEPS.map((s) => s.label)).toEqual(["Member", "Plan", "Payment", "Invoice & done"]);
  });

  it("searches a phone by its last ten digits, and text from two characters", () => {
    expect(personSearchTerm("a")).toBe("");
    expect(personSearchTerm(" Asha ")).toBe("Asha");
    expect(personSearchTerm("M-000005")).toBe("M-000005");
    expect(personSearchTerm("+91 98123-00015")).toBe("9812300015");
  });

  it("carries what was searched for into the new member form", () => {
    expect(detailsFromSearch("Asha Rani Verma")).toEqual({ firstName: "Asha", lastName: "Rani Verma" });
    expect(detailsFromSearch("Asha")).toEqual({ firstName: "Asha" });
    expect(detailsFromSearch("98123 00015")).toEqual({ phone: "98123 00015" });
    expect(detailsFromSearch("asha@example.test")).toEqual({ email: "asha@example.test" });
    expect(detailsFromSearch("M-000005")).toEqual({});
    expect(detailsFromSearch("  ")).toEqual({});
  });

  it("moves forwards and back one step at a time, with nothing to go back to at the ends", () => {
    expect(nextStep("person")).toBe("plan");
    expect(nextStep("plan")).toBe("payment");
    expect(nextStep("payment")).toBe("done");
    expect(previousStep("payment")).toBe("plan");
    expect(previousStep("plan")).toBe("person");
    expect(previousStep("person")).toBeNull();
    expect(previousStep("done")).toBeNull();
  });

  it("needs a new member's name, mobile and email, and a reason for a shared phone", () => {
    const complete = { ...EMPTY_MEMBER, firstName: "Asha", lastName: "Verma", phone: "+91900", email: "a@b.test" };
    const problem = (draft: typeof complete) => memberProblem(draft, "2026-12-24");
    expect(problem(EMPTY_MEMBER)).toBe("Mobile number and email are required.");
    expect(problem({ ...complete, firstName: " " })).toBe("First and last name cannot be blank.");
    expect(problem({ ...complete, allowDuplicatePhone: true })).toBe("Enter why the phone number is shared.");
    expect(problem(complete)).toBeNull();
    const more = { ...complete.more, emergencyName: "Ravi" };
    expect(problem({ ...complete, more })).toBe("Enter the emergency contact's mobile number.");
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
    expect(paymentProblem(partial(0), 150000, true)).toBe("Enter the amount received.");
    expect(paymentProblem(partial(Number.NaN), 150000, true)).toBe("Enter the amount received.");
    expect(paymentProblem(partial(150000), 150000, true)).toBe("A partial payment is less than the invoice total.");
    expect(paymentProblem(partial(149999), 150000, true)).toBeNull();
    expect(paymentProblem({ ...EMPTY_PAYMENT, method: "cash" }, 150000, false)).toBeNull();
    expect(paymentProblem({ ...EMPTY_PAYMENT, choice: "later" }, 150000, false)).toBeNull();
  });

  it("takes the payment online once Razorpay is connected, and says so when it is not", () => {
    expect(EMPTY_PAYMENT.method).toBe("razorpay");
    expect(paymentProblem({ ...EMPTY_PAYMENT, method: "manual" }, 150000, true)).toBe("Choose how it was paid.");
    const online = { ...EMPTY_PAYMENT, method: "razorpay" as const };
    expect(paymentProblem(online, 150000, false)).toBe("Connect Razorpay first, or choose another payment method.");
    expect(paymentProblem(online, 150000, true)).toBeNull();
    // Nothing is taken now, so the method does not matter.
    expect(paymentProblem({ ...online, choice: "later" }, 150000, false)).toBeNull();
    expect(saveLabel(EMPTY_PAYMENT, 150000, money)).toBe("Pay now ₹1500");
  });

  it("checks the plan, dates and discount", () => {
    expect(planProblem(enroll, null)).toBe("Create or select an active membership plan first.");
    expect(planProblem({ ...enroll, startDate: "" }, plan)).toBe("Choose the start date.");
    expect(planProblem({ ...enroll, discountMinor: 150001 }, plan)).toBe("The discount cannot exceed the plan price.");
    expect(planProblem({ ...enroll, discountMinor: 100 }, plan)).toBe("Enter a reason for the discount.");
    expect(planProblem({ ...enroll, discountMinor: 100, discountReason: "Festive offer" }, plan)).toBeNull();
  });

  it("names what the final button does", () => {
    expect(saveLabel({ ...EMPTY_PAYMENT, method: "cash" }, 150000, money)).toBe("Save and collect ₹1500");
    expect(saveLabel({ ...EMPTY_PAYMENT, method: "cash", choice: "partial", partialMinor: 50000 }, 150000, money)).toBe(
      "Save and collect ₹500",
    );
    expect(saveLabel({ ...EMPTY_PAYMENT, choice: "partial" }, 150000, money)).toBe("Save");
    expect(saveLabel({ ...EMPTY_PAYMENT, choice: "later" }, 150000, money)).toBe("Save, pay later");
    // A fully discounted plan has nothing to collect.
    expect(saveLabel(EMPTY_PAYMENT, 0, money)).toBe("Save");
  });
});
