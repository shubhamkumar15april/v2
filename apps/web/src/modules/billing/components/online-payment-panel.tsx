"use client";

// Pay now, waiting: the member scans the QR code or opens Razorpay's page and pays with any UPI app, card, net banking
// or wallet. The screen moves on by itself once Razorpay confirms the payment; nobody types a reference.
import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { isDemoMode } from "@/shared/config/mode";
import { StatusBadge } from "@/shared/ui/status-badge";
import { formatDateTime, formatMoneyMinor } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { useOnlinePayment, type OnlinePaymentTarget } from "../lib/use-online-payment";
import { QrImage } from "@/shared/ui/qr-image";

export function OnlinePaymentPanel({
  onClose,
  closeLabel = "Close",
  ...target
}: OnlinePaymentTarget & {
  /** Leaves the screen with the link still open; without it the desk can only wait or stop the link. */
  onClose?: () => void;
  closeLabel?: string;
}) {
  const timeZone = useBranchTimeZone();
  const { view, stopping, stop, checkNow, restart, simulate } = useOnlinePayment(target);
  const [copied, setCopied] = useState(false);
  const { forMember } = target;
  const anotherWay = forMember ? null : (
    <Button type="button" variant="secondary" loading={stopping} onClick={() => void stop()}>
      Take it another way
    </Button>
  );

  if (view.phase === "starting") {
    return (
      <p role="status" className="flex items-center gap-2 py-6 text-sm text-[var(--color-text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Asking Razorpay for the payment page…
      </p>
    );
  }
  if (view.phase === "paid") {
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm font-semibold text-[var(--color-success-text)]"
      >
        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        {formatMoneyMinor(view.request.amountMinor, view.request.currency)} received. Confirmed by Razorpay.
      </p>
    );
  }
  if (view.phase === "review") {
    return (
      <div className="space-y-3">
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>{formatMoneyMinor(view.request.amountMinor, view.request.currency)} was paid online,</strong> but
            this invoice no longer has that much due.{" "}
            {forMember
              ? "Please do not pay again: the gym will check it."
              : "Do not take the money again: an owner must check it under payments to review."}
          </span>
        </p>
        {onClose ? (
          <Button type="button" variant="secondary" onClick={onClose}>
            {closeLabel}
          </Button>
        ) : null}
      </div>
    );
  }
  if (view.phase === "failed" || view.phase === "expired") {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {view.phase === "failed" ? view.message : "This payment link has ended and nothing was paid."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={restart}>
            {view.phase === "failed" ? "Try again" : "Make a new link"}
          </Button>
          {anotherWay}
          {forMember && onClose ? (
            <Button type="button" variant="ghost" onClick={onClose}>
              {closeLabel}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const { request, paused, note } = view;
  const amount = formatMoneyMinor(request.amountMinor, request.currency);
  const payUrl = request.payUrl?.startsWith("https://") ? request.payUrl : null;
  return (
    <div className="space-y-4" data-testid="online-payment">
      <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
        {payUrl ? (
          // On a phone the member opens the page itself; the code is for a screen somebody else can scan.
          <div className={forMember ? "hidden sm:block" : undefined}>
            <QrImage text={payUrl} label={`QR code to pay ${amount} online`} side={196} />
          </div>
        ) : null}
        <div className="min-w-0 flex-1 space-y-2">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-2xl font-bold text-[var(--color-text-primary)] tabular-nums">{amount}</span>
            {request.testMode ? <StatusBadge tone="warning" label="Test mode: no real money" /> : null}
          </p>
          <p className="text-sm text-[var(--color-text-primary)]">
            {forMember
              ? "Open Razorpay's payment page and pay by UPI, card, net banking or wallet."
              : "Ask the member to scan this with their phone, then pay by UPI, card, net banking or wallet."}
          </p>
          <p role="status" className="flex items-center gap-2 text-sm font-medium text-[var(--color-accent-text)]">
            {paused ? (
              "Checking has paused."
            ) : (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Waiting for the payment. This screen updates by itself.
              </>
            )}
          </p>
          {note ? <p className="text-sm text-[var(--color-warning-text)]">{note}</p> : null}
          <p className="text-xs text-[var(--color-text-secondary)]">
            The link works until {formatDateTime(request.expiresAt, timeZone)}. You can leave and come back to it from
            {forMember ? " this page" : " the invoice"}.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
        {isDemoMode() && simulate ? (
          <Button type="button" onClick={simulate}>
            Simulate the payment (demo)
          </Button>
        ) : payUrl ? (
          <>
            {paused ? (
              <Button type="button" onClick={checkNow}>
                Check now
              </Button>
            ) : null}
            <Button asChild variant={paused ? "secondary" : "primary"}>
              <a href={payUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span>Open payment page</span>
              </a>
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void navigator.clipboard?.writeText(payUrl).then(() => setCopied(true))}
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              <span>{copied ? "Link copied" : "Copy link"}</span>
            </Button>
          </>
        ) : null}
        {anotherWay}
        {onClose ? (
          <Button type="button" variant="ghost" disabled={stopping} onClick={onClose}>
            {closeLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
