"use client";

export type InvoiceTab = "outstanding" | "paid" | "all";

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card (POS)",
  bank_transfer: "Bank transfer",
  other: "Other",
};
