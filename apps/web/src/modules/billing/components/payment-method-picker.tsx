"use client";

import React from "react";
import { cn } from "@/shared/lib/utils";
import { MANUAL_PAYMENT_METHODS, type PaymentPick } from "../lib/payment-methods";

/**
 * How the member pays: Pay now first, and "Paid another way" for money the desk took itself. The other ways only appear
 * after that choice, and one must be named. `manualOnly` leaves Pay now out where there is no invoice to pay online.
 */
export function PaymentMethodPicker({
  idPrefix,
  value,
  onChange,
  manualOnly = false,
}: {
  idPrefix: string;
  value: PaymentPick;
  onChange: (value: PaymentPick) => void;
  manualOnly?: boolean;
}) {
  const online = value === "razorpay";
  const card = (checked: boolean) =>
    cn(
      "flex cursor-pointer items-start gap-3 rounded-xl border p-4",
      checked
        ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
        : "border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]",
    );
  return (
    <div className="space-y-3">
      {manualOnly ? null : (
        <div role="radiogroup" aria-label="How is it paid?" className="grid gap-3 @xl:grid-cols-2">
          <label className={card(online)}>
            <input
              type="radio"
              name={`${idPrefix}-way`}
              checked={online}
              onChange={() => onChange("razorpay")}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-semibold text-[var(--color-text-primary)]">Pay now</span>
              <span className="block text-xs text-[var(--color-text-secondary)]">
                UPI, card, net banking or wallet through Razorpay. Confirmed by itself.
              </span>
            </span>
          </label>
          <label className={card(!online)}>
            <input
              type="radio"
              name={`${idPrefix}-way`}
              checked={!online}
              onChange={() => onChange("manual")}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-semibold text-[var(--color-text-primary)]">Paid another way</span>
              <span className="block text-xs text-[var(--color-text-secondary)]">
                The desk already has the money and records it.
              </span>
            </span>
          </label>
        </div>
      )}
      {online ? null : (
        <div className="@xl:max-w-sm">
          <label htmlFor={`${idPrefix}-method`} className="mb-1 block text-xs font-medium">
            How was it paid?
          </label>
          <select
            id={`${idPrefix}-method`}
            value={value === "manual" ? "" : value}
            onChange={(e) => onChange((e.target.value || "manual") as PaymentPick)}
            className="field w-full bg-[var(--color-bg-subtle)]"
          >
            <option value="">Choose…</option>
            {MANUAL_PAYMENT_METHODS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Recorded manually. Not verified by a bank or payment provider.
          </p>
        </div>
      )}
    </div>
  );
}
