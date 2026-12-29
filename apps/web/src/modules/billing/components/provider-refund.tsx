"use client";

import React from "react";
import type { PaymentDetail } from "../api/ledger";
import { formatMoneyMinor } from "@/shared/lib/format";

/** For a payment that came through Razorpay: let Razorpay send it back, or record what was already given back. */
export function RefundWayChoice({ byHand, onChange }: { byHand: boolean; onChange: (byHand: boolean) => void }) {
  const ways = [
    {
      byHand: false,
      label: "Send it back through Razorpay",
      detail: "It goes back to the card, bank account or UPI ID it came from.",
    },
    {
      byHand: true,
      label: "I already gave the money back",
      detail: "Forge only records it. No money is sent.",
    },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-xs font-medium">How is the money returned?</legend>
      {ways.map((way) => (
        <label
          key={way.label}
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-[var(--color-border)] p-3 text-sm"
        >
          <input
            type="radio"
            name="refund-way"
            className="mt-1"
            checked={byHand === way.byHand}
            onChange={() => onChange(way.byHand)}
          />
          <span>
            <span className="block font-medium">{way.label}</span>
            <span className="block text-xs text-[var(--color-text-secondary)]">{way.detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const states = {
  pending: { title: "On its way", tone: "warning" },
  failed: { title: "Failed. No money was sent", tone: "danger" },
  review: { title: "Sent back, but not recorded. Please check", tone: "danger" },
  awaiting_approval: { title: "Waiting for a second person", tone: "warning" },
  declined: { title: "Declined. No money was sent", tone: "info" },
} as const;

function explain(request: PaymentDetail["refundRequests"][number]): string | null {
  const by = request.requestedByName ?? "somebody who left";
  if (request.status === "awaiting_approval")
    return `${request.reason}. Asked for by ${by}. Somebody else who may refund has to approve it.`;
  if (request.status === "declined") return `By ${request.decidedByName ?? "somebody who left"}. Asked for by ${by}.`;
  if (request.status === "pending")
    return "Razorpay has not confirmed it yet. Forge checks by itself and records it when the money has gone back.";
  return request.failureReason;
}

/** Refunds that did not simply go through. A processed one is an ordinary refund. */
export function ProviderRefundList({
  requests,
  currency,
}: {
  requests: PaymentDetail["refundRequests"];
  currency: string;
}) {
  const open = requests.filter((request) => request.status !== "processed");
  if (!open.length) return null;
  return (
    <ul aria-label="Refunds that are not recorded" className="space-y-2">
      {open.map((request) => {
        const state = states[request.status as keyof typeof states];
        return (
          <li
            key={request.id}
            className="rounded-lg border p-3 text-sm"
            style={{
              borderColor: `var(--color-${state.tone})`,
              background: `var(--color-${state.tone}-bg)`,
              color: `var(--color-${state.tone}-text)`,
            }}
          >
            <span className="font-semibold">
              {formatMoneyMinor(request.amountMinor, currency)}: {state.title}
            </span>
            <span className="block text-xs">{explain(request)}</span>
          </li>
        );
      })}
    </ul>
  );
}
