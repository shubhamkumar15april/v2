"use client";


export type InvoiceTab = "outstanding" | "paid" | "all";


export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card (POS)",
  bank_transfer: "Bank transfer",
  other: "Other",
};


export function InvoiceTone(status: string) {
  if (status === "paid") return "active" as const;
  if (status === "partially_paid") return "warning" as const;
  if (status === "void") return "neutral" as const;
  return "danger" as const;
}
