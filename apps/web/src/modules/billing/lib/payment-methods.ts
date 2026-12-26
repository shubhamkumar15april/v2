// The ways a payment is taken, named once. Pay now (Razorpay) comes first everywhere; the ways the desk records by
// hand stay behind "Paid another way", with none of them chosen for the desk.
import type { DemoPayment } from "@/demo/types";

export type PaymentMethod = DemoPayment["method"];
export type ManualPaymentMethod = Exclude<PaymentMethod, "razorpay">;

/** What a payment form holds: Pay now, a way the desk names, or "manual" until it names one. */
export type PaymentPick = PaymentMethod | "manual";

export const MANUAL_PAYMENT_METHODS: readonly { id: ManualPaymentMethod; label: string }[] = [
  { id: "cash", label: "Cash" },
  { id: "upi_manual", label: "UPI to the gym" },
  { id: "card_manual", label: "Card machine" },
  { id: "bank_transfer", label: "Bank transfer" },
  { id: "other", label: "Other" },
];

/** How a recorded payment reads in lists, invoices and receipts. */
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  razorpay: "Online (Razorpay)",
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card (POS)",
  bank_transfer: "Bank transfer",
  other: "Other",
};

export const CHOOSE_MANUAL_METHOD = "Choose how it was paid.";
