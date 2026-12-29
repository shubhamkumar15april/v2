"use client";

import React, { useState } from "react";
import { decideRefund, refundOutcome } from "@/shared/api/approvals";
import { useSession } from "@/shared/auth/session-context";
import { formatMoneyMinor } from "@/shared/lib/format";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import type { PaymentDetail } from "../api/ledger";

/** What the person looking at a waiting refund can do: approve or decline somebody else's, take back their own. */
export function RefundDecision({
  request,
  currency,
  onDecided,
  onProblem,
}: {
  request: PaymentDetail["refundRequests"][number];
  currency: string;
  onDecided: (message: string) => Promise<void>;
  onProblem: (message: string) => void;
}) {
  const { apiFetch } = useSession();
  const [asking, setAsking] = useState<"approve" | "decline" | null>(null);
  const own = request.requestedByMe === true;
  const amount = formatMoneyMinor(request.amountMinor, currency);
  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-[var(--color-text-secondary)]">
        {own
          ? "You asked for this refund, so somebody else has to approve it."
          : `${request.requestedByName ?? "Somebody"} asked for a refund of ${amount}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {own ? null : (
          <Button type="button" onClick={() => setAsking("approve")}>
            Approve
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={() => setAsking("decline")}>
          {own ? "Take it back" : "Decline"}
        </Button>
      </div>
      {asking === "approve" ? (
        <ConfirmedForm
          idPrefix="approve-refund"
          title={`Approve the refund of ${amount}`}
          description={`Reason: ${request.reason}. This cannot be undone.`}
          submitLabel={`Refund ${amount}`}
          danger
          onClose={() => setAsking(null)}
          onSubmit={async (stepUp) => {
            const decided = await decideRefund(apiFetch, request.id, "approve", stepUp);
            setAsking(null);
            await onDecided(refundOutcome(decided));
          }}
        />
      ) : null}
      <ConfirmDialog
        open={asking === "decline"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={own ? "Take this refund back?" : "Decline this refund?"}
        description={`${amount}: ${request.reason}`}
        consequence="No money is given back. It can be asked for again."
        confirmLabel={own ? "Take it back" : "Decline"}
        onConfirm={async () => {
          try {
            await decideRefund(apiFetch, request.id, "decline");
            await onDecided(own ? "You took the refund back." : "You declined the refund.");
          } catch (cause) {
            onProblem(cause instanceof Error ? cause.message : "That could not be saved. Try again.");
          }
          setAsking(null);
        }}
      />
    </div>
  );
}
