"use client";

// The desk's UPI payment QR: the exact amount due, payable to the branch's UPI ID. Scanning records nothing;
// staff confirm the payment with method UPI once the member's app shows it paid.
import React from "react";
import { QrCode } from "lucide-react";
import { formatMoneyMinor } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { buildUpiIntent, upiUnavailableReason } from "../lib/upi";
import { BranchUpiSetup } from "./payment-setup";
import { QrImage } from "@/shared/ui/qr-image";

export interface UpiPaymentQrProps {
  /** The amount due in minor units (paise). */
  amountMinor: number;
  currency: string;
  /** The invoice number or plan name the payer sees as the note. */
  note?: string | null;
  /** Smaller QR for inline payment forms. */
  compact?: boolean;
  className?: string;
}

export function UpiPaymentQr({ amountMinor, currency, note, compact = false, className }: UpiPaymentQrProps) {
  const profile = useBranchProfile();
  const payee = { vpa: profile.upiVpa ?? "", payeeName: profile.upiPayeeName || profile.name };
  const request = { amountMinor, currency, note };
  const reason = upiUnavailableReason(payee, request);
  const intent = reason ? null : buildUpiIntent(payee, request);

  const frame = cn(
    "upi-payment-qr rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs",
    className,
  );

  // Not knowing the UPI ID is not the same as having none: say which, so nobody is told to set it up again.
  if (reason === "no-vpa" && profile.details === "loading") {
    return (
      <p role="status" className={frame} data-testid="upi-qr-loading">
        Loading the branch&apos;s UPI ID…
      </p>
    );
  }
  if (reason === "no-vpa" && profile.details === "error") {
    return (
      <div role="alert" className={frame} data-testid="upi-qr-error">
        <p className="font-semibold text-[var(--color-danger-text)]">The branch&apos;s UPI ID could not be loaded.</p>
        <p className="mt-1 mb-2 text-[var(--color-text-secondary)]">
          The payment QR needs it. You can still record a payment made another way.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={() => void profile.reloadDetails()}>
          Try again<span className="sr-only">: UPI ID</span>
        </Button>
      </div>
    );
  }
  if (reason === "no-vpa") return <BranchUpiSetup />;
  if (reason === "currency") {
    return (
      <p className={frame} data-testid="upi-qr-currency">
        UPI QR codes are for INR amounts only; this branch bills in {currency}.
      </p>
    );
  }
  if (reason === "amount" || !intent) {
    return (
      <p className={frame} data-testid="upi-qr-amount">
        Enter an amount above zero to show the UPI QR.
      </p>
    );
  }

  const side = compact ? 148 : 196;
  return (
    <figure className={cn(frame, "flex flex-wrap items-center gap-4")} data-testid="upi-qr">
      <QrImage
        text={intent}
        label={`UPI QR to pay ${formatMoneyMinor(amountMinor, currency)} to ${payee.vpa}`}
        side={side}
        data-upi-intent={intent}
      />
      <figcaption className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-1.5 font-semibold text-[var(--color-text-primary)]">
          <QrCode className="h-3.5 w-3.5" aria-hidden />
          Scan to pay with any UPI app
        </p>
        <p className="text-lg font-bold tabular-nums text-[var(--color-text-primary)]">
          {formatMoneyMinor(amountMinor, currency)}
        </p>
        <p className="text-[var(--color-text-secondary)]">
          To <span className="font-medium text-[var(--color-text-primary)]">{payee.payeeName}</span>{" "}
          <span className="font-mono">({payee.vpa})</span>
        </p>
        {note?.trim() ? <p className="text-[var(--color-text-secondary)]">Note: {note.trim()}</p> : null}
        <p className="no-print text-[var(--color-text-secondary)]">
          Scanning records nothing. When the member&apos;s app shows the payment done, record it here with method UPI.
        </p>
      </figcaption>
    </figure>
  );
}
