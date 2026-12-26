// UPI payment intents for the desk's payment QR. A QR only asks the payer's UPI app to pay this amount to the
// branch's UPI ID: Forge records nothing until staff confirm the payment with method UPI, as for any manual payment.

import { UPI_VPA_PATTERN } from "@/shared/lib/upi-vpa";

export { UPI_VPA_PATTERN };

/** UPI moves Indian rupees only. */
export const UPI_CURRENCY = "INR";

/** Longest transaction note sent (`tn`); payment apps truncate or reject longer notes. */
export const UPI_NOTE_MAX = 50;

export interface UpiPayee {
  /** The branch's UPI ID (VPA), e.g. `forgegym@okaxis`. */
  vpa: string;
  /** Shown by the payer's app; the branch name when no payee name is set. */
  payeeName: string;
}

export interface UpiRequest {
  /** The amount due in minor units (paise); always an integer. */
  amountMinor: number;
  currency: string;
  /** The invoice number, or another short note the payer sees. */
  note?: string | null;
}

/** "1499.00" from 149900 paise: exact integer arithmetic, two decimals as UPI expects. */
export function upiAmount(amountMinor: number): string {
  const minor = Math.trunc(amountMinor);
  const rupees = Math.floor(minor / 100);
  const paise = minor % 100;
  return `${rupees}.${String(paise).padStart(2, "0")}`;
}

/** Percent-encodes a value; `@` stays literal because some UPI apps do not decode `%40` in `pa`. */
function encodeUpiValue(value: string): string {
  return encodeURIComponent(value).replace(/%40/g, "@");
}

/** Why no QR can be shown for this request, or null when it can. */
export function upiUnavailableReason(
  payee: Partial<UpiPayee> | null | undefined,
  request: UpiRequest,
): "no-vpa" | "currency" | "amount" | null {
  if (!payee?.vpa || !UPI_VPA_PATTERN.test(payee.vpa)) return "no-vpa";
  if (request.currency.toUpperCase() !== UPI_CURRENCY) return "currency";
  if (!Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0) return "amount";
  return null;
}

/**
 * `upi://pay?pa=<VPA>&pn=<payee>&am=<amount>&cu=INR&tn=<note>`: the NPCI UPI deep-link every UPI app scans.
 * Throws when the request has no usable VPA, is not in INR, or has no positive amount.
 */
export function buildUpiIntent(payee: UpiPayee, request: UpiRequest): string {
  const reason = upiUnavailableReason(payee, request);
  if (reason) throw new Error(`Cannot build a UPI payment request: ${reason}.`);
  const params = [
    `pa=${encodeUpiValue(payee.vpa.trim())}`,
    `pn=${encodeUpiValue(payee.payeeName.trim() || payee.vpa.trim())}`,
    `am=${upiAmount(request.amountMinor)}`,
    `cu=${UPI_CURRENCY}`,
  ];
  const note = request.note?.trim().slice(0, UPI_NOTE_MAX);
  if (note) params.push(`tn=${encodeUpiValue(note)}`);
  return `upi://pay?${params.join("&")}`;
}
