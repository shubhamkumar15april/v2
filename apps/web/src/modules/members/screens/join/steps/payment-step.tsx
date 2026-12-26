"use client";

import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { RequiredMark } from "@/shared/ui/required-mark";
import { OnlinePaymentSetup, PaymentMethodPicker, UpiPaymentQr } from "@/modules/billing";
import { formatMoneyMinor } from "@/shared/lib/format";
import { majorToMinor, minorToMajorInput, minorUnitStep } from "@/shared/lib/money";
import { ChoiceCard, StepActions } from "../enroll-pay-parts";
import { amountNowMinor, saveLabel, type PaymentDraft } from "../enroll-pay-model";
import { JoinAlert, joinInputClass, joinLabelClass } from "../join-flow";

/** Step 3: how the fee is settled. Its Save button stores everything. */
export function PaymentStep({
  draft,
  onChange,
  totalMinor,
  currency,
  planName,
  onlineReady,
  problem,
  busy,
  onSave,
  onBack,
  onCancel,
}: {
  draft: PaymentDraft;
  onChange: (patch: Partial<PaymentDraft>) => void;
  totalMinor: number;
  currency: string;
  planName: string | null;
  /** Razorpay is connected. */
  onlineReady: boolean;
  problem: string | null;
  busy: boolean;
  onSave: () => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  const money = (minor: number) => formatMoneyMinor(minor, currency);
  const { method } = draft;
  const online = method === "razorpay";
  const [partialText, setPartialText] = useState(
    draft.partialMinor > 0 ? minorToMajorInput(draft.partialMinor, currency) : "",
  );
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Card className="space-y-4">
        <CardTitle id="enroll-payment">Take the payment</CardTitle>
        <div role="radiogroup" aria-labelledby="enroll-payment" className="grid gap-3 @2xl:grid-cols-3">
          <ChoiceCard
            name="payment-choice"
            value="full"
            checked={draft.choice === "full"}
            onChange={() => onChange({ choice: "full" })}
            title="Full payment"
            detail={`Take ${money(totalMinor)} now.`}
          />
          <ChoiceCard
            name="payment-choice"
            value="partial"
            checked={draft.choice === "partial"}
            onChange={() => onChange({ choice: "partial" })}
            title="Part payment"
            detail="Take some now; the rest stays due."
          />
          <ChoiceCard
            name="payment-choice"
            value="later"
            checked={draft.choice === "later"}
            onChange={() => onChange({ choice: "later" })}
            title="Pay later"
            detail="Take nothing now; it all stays due."
          />
        </div>

        {draft.choice !== "later" ? (
          <>
            {draft.choice === "partial" ? (
              <div className="@xl:max-w-sm">
                <label htmlFor="enroll-amount" className={joinLabelClass}>
                  Amount now ({currency})
                  <RequiredMark />
                </label>
                <input
                  id="enroll-amount"
                  type="number"
                  step={minorUnitStep(currency)}
                  min={minorUnitStep(currency)}
                  value={partialText}
                  onChange={(e) => {
                    setPartialText(e.target.value);
                    const minor = majorToMinor(e.target.value, currency);
                    onChange({ partialMinor: Number.isFinite(minor) ? minor : 0 });
                  }}
                  className={`${joinInputClass} tabular-nums`}
                />
              </div>
            ) : null}
            <PaymentMethodPicker idPrefix="enroll" value={method} onChange={(next) => onChange({ method: next })} />
            {!online ? (
              <div className="@xl:max-w-sm">
                <label htmlFor="enroll-reference" className={joinLabelClass}>
                  Reference (UTR / slip)
                </label>
                <input
                  id="enroll-reference"
                  value={draft.reference}
                  onChange={(e) => onChange({ reference: e.target.value })}
                  className={joinInputClass}
                />
              </div>
            ) : null}
          </>
        ) : null}
        {draft.choice !== "later" && online ? (
          onlineReady ? (
            <p className="text-sm text-[var(--color-text-secondary)]">
              Pay now saves the enrollment and opens a QR code. The payment is recorded by itself once the member has
              paid.
            </p>
          ) : (
            <OnlinePaymentSetup idPrefix="enroll-connect" />
          )
        ) : null}
        {draft.choice !== "later" && method === "upi_manual" ? (
          <UpiPaymentQr compact amountMinor={amountNowMinor(draft, totalMinor)} currency={currency} note={planName} />
        ) : null}
        {problem ? <JoinAlert>{problem}</JoinAlert> : null}
        <StepActions onBack={onBack} onCancel={onCancel} busy={busy}>
          <Button type="submit" loading={busy}>
            {saveLabel(draft, totalMinor, money)}
          </Button>
        </StepActions>
      </Card>
    </form>
  );
}
