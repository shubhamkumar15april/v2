"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { RequiredMark } from "@/shared/ui/required-mark";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { majorToMinor, minorToMajorInput, minorUnitStep } from "@/shared/lib/money";
import { NextButton, StepActions } from "../enroll-pay-parts";
import type { PlanDraft, PlanOption } from "../enroll-pay-model";
import { JoinAlert, joinInputClass, joinLabelClass } from "../join-flow";

/** Step 2: the plan, its dates, the trainer and (for management) a discount. */
export function PlanStep({
  plans,
  plansFailed,
  trainers,
  plan,
  draft,
  onChange,
  endDate,
  currency,
  canDiscount,
  duesMinor,
  problem,
  busy,
  onNext,
  onSaveLater,
  onBack,
  onCancel,
}: {
  plans: PlanOption[];
  plansFailed: boolean;
  trainers: { id: string; name: string }[];
  plan: PlanOption | null;
  draft: PlanDraft;
  onChange: (patch: Partial<PlanDraft>) => void;
  endDate: string;
  currency: string;
  canDiscount: boolean;
  /** What an existing member already owes; it stays on their account. */
  duesMinor: number;
  problem: string | null;
  busy: boolean;
  onNext: () => void;
  onSaveLater: () => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  // Kept as typed, so "12." and "" survive while the amount is edited.
  const [discountText, setDiscountText] = useState(
    draft.discountMinor > 0 ? minorToMajorInput(draft.discountMinor, currency) : "",
  );
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <Card className="space-y-4">
        <CardTitle>Choose the plan</CardTitle>
        {duesMinor > 0 ? (
          <p className="rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-xs text-[var(--color-warning-text)]">
            Previous dues: <strong className="tabular-nums">{formatMoneyMinor(duesMinor, currency)}</strong>. They stay
            on the account; collect them from Member accounts.
          </p>
        ) : null}

        {plansFailed ? (
          <JoinAlert>Plans could not be loaded. Reload the page to try again.</JoinAlert>
        ) : plans.length === 0 ? (
          <EmptyState
            title="This branch has no active plans"
            description="Create a plan, then come back to enroll the member."
            action={
              <Button asChild size="sm">
                <Link href="/plans">Create a plan</Link>
              </Button>
            }
          />
        ) : (
          <div className="grid gap-4 @xl:grid-cols-2">
            <div className="@xl:col-span-2">
              <label htmlFor="enroll-plan" className={joinLabelClass}>
                Membership plan
                <RequiredMark />
              </label>
              <select
                id="enroll-plan"
                value={draft.planVersionId}
                onChange={(e) => onChange({ planVersionId: e.target.value })}
                className={joinInputClass}
              >
                {plans.map((o) => (
                  <option key={o.versionId} value={o.versionId}>
                    {o.planName} · {formatMoneyMinor(o.priceMinor, o.currency)} / {o.durationDays} days
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="enroll-start" className={joinLabelClass}>
                Start date
                <RequiredMark />
              </label>
              <input
                id="enroll-start"
                type="date"
                value={draft.startDate}
                onChange={(e) => onChange({ startDate: e.target.value })}
                className={joinInputClass}
              />
            </div>
            <div>
              <span className={joinLabelClass}>End date</span>
              <p className="flex min-h-10 items-center text-sm text-[var(--color-text-primary)] tabular-nums">
                {endDate ? formatDate(endDate) : "—"}
                {plan ? (
                  <span className="ml-1.5 text-xs text-[var(--color-text-secondary)]">({plan.durationDays} days)</span>
                ) : null}
              </p>
            </div>
            <div>
              <label htmlFor="enroll-trainer" className={joinLabelClass}>
                Trainer
              </label>
              <select
                id="enroll-trainer"
                value={draft.trainerId}
                onChange={(e) => onChange({ trainerId: e.target.value })}
                className={joinInputClass}
              >
                <option value="">Unassigned</option>
                {trainers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            {canDiscount ? (
              <div>
                <label htmlFor="enroll-discount" className={joinLabelClass}>
                  Discount ({currency})
                </label>
                <input
                  id="enroll-discount"
                  type="number"
                  min="0"
                  step={minorUnitStep(currency)}
                  value={discountText}
                  onChange={(e) => {
                    setDiscountText(e.target.value);
                    const minor = majorToMinor(e.target.value, currency);
                    onChange({ discountMinor: Number.isFinite(minor) ? Math.max(0, minor) : 0 });
                  }}
                  className={`${joinInputClass} tabular-nums`}
                />
              </div>
            ) : null}
            {canDiscount && draft.discountMinor > 0 ? (
              <div className="@xl:col-span-2">
                <label htmlFor="enroll-discount-reason" className={joinLabelClass}>
                  Discount reason
                  <RequiredMark />
                </label>
                <input
                  id="enroll-discount-reason"
                  maxLength={200}
                  value={draft.discountReason}
                  onChange={(e) => onChange({ discountReason: e.target.value })}
                  className={joinInputClass}
                />
              </div>
            ) : null}
          </div>
        )}
        {problem ? <JoinAlert>{problem}</JoinAlert> : null}
        <StepActions
          onBack={onBack}
          onCancel={onCancel}
          busy={busy}
          save={{ label: "Save, pay later", onClick: onSaveLater, disabled: plans.length === 0 }}
        >
          <NextButton to="payment" disabled={busy || plans.length === 0} />
        </StepActions>
      </Card>
    </form>
  );
}
