"use client";

// The right-hand column of Enroll and pay: what the branch is ready for, and the running summary.
import React from "react";
import { Check, Minus } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { SummaryRow } from "./enroll-pay-parts";
import type { PlanDraft, PlanOption } from "./enroll-pay-model";

/** What enrolling here depends on, from what the page already loaded. */
export function BranchChecks({
  planCount,
  plansFailed,
  onlineReady,
}: {
  /** `null` until the plans are in. */
  planCount: number | null;
  plansFailed: boolean;
  onlineReady: boolean;
}) {
  const checks = [
    { ok: true, text: "One member per mobile number" },
    {
      ok: !plansFailed && Boolean(planCount),
      text: plansFailed
        ? "Plans could not be loaded"
        : planCount === null
          ? "Loading plans…"
          : planCount === 0
            ? "No plans on sale yet"
            : `${planCount} ${planCount === 1 ? "plan" : "plans"} on sale`,
    },
    {
      ok: onlineReady,
      text: onlineReady ? "Pay now ready (Razorpay)" : "Pay now is not set up yet; step 3 shows how",
    },
  ];
  return (
    <Card role="region" aria-labelledby="enroll-checks">
      <CardTitle id="enroll-checks" className="text-sm">
        Branch checks
      </CardTitle>
      <ul className="mt-3 space-y-2 text-[13px]">
        {checks.map((check) => (
          <li key={check.text} className="flex items-start gap-2">
            {check.ok ? (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-success)]" aria-hidden="true" />
            ) : (
              <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
            )}
            {check.text}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function EnrollSummary({
  name,
  plan,
  draft,
  endDate,
  totalMinor,
  currency,
  paying,
}: {
  name: string;
  /** Null until the Plan step is reached. */
  plan: PlanOption | null;
  draft: PlanDraft;
  endDate: string;
  totalMinor: number;
  currency: string;
  /** On the Payment step: what is taken now and what stays due. */
  paying: { nowMinor: number; dueMinor: number } | null;
}) {
  const money = (minor: number) => formatMoneyMinor(minor, currency);
  return (
    <Card role="region" aria-labelledby="enroll-summary">
      <CardTitle id="enroll-summary" className="text-sm">
        Summary
      </CardTitle>
      <dl className="mt-2 text-[13px]">
        <SummaryRow term="Member" value={name || "—"} />
        <SummaryRow term="Plan" value={plan ? plan.planName : "Chosen in step 2"} />
        <SummaryRow
          term="Period"
          value={plan && endDate ? `${formatDate(draft.startDate)} – ${formatDate(endDate)}` : "—"}
        />
        {plan ? <SummaryRow term="Price" value={money(plan.priceMinor)} /> : null}
        {plan && draft.discountMinor > 0 ? (
          <SummaryRow term="Discount" value={`− ${money(draft.discountMinor)}`} />
        ) : null}
        <SummaryRow term="Total" value={plan ? money(totalMinor) : "—"} strong />
        {paying ? (
          <>
            <SummaryRow term="Paying now" value={money(paying.nowMinor)} />
            <SummaryRow term="Still due" value={money(paying.dueMinor)} />
          </>
        ) : null}
      </dl>
      <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
        {plan ? "Nothing is saved until you press the last button." : "Nothing is saved until you press a Save button."}
      </p>
    </Card>
  );
}
