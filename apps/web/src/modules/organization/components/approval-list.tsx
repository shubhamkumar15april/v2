"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  decideApproval,
  decideRefund,
  refundOutcome,
  type Approval,
  type ApprovalDecided,
  type ApprovalKind,
} from "@/shared/api/approvals";
import { useSession } from "@/shared/auth/session-context";
import { formatDateTime, formatMoneyMinor } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { StatusBadge } from "@/shared/ui/status-badge";

const KIND_NAMES: Record<ApprovalKind, string> = {
  refund: "Refund",
  discount: "Discount",
  void: "Void an invoice",
  expense: "Expense",
  owner: "New access to everything",
};

const recordHref = ({ paymentId, invoiceId, memberId }: Approval): string | null =>
  paymentId
    ? `/billing/payments/view?id=${encodeURIComponent(paymentId)}`
    : invoiceId
      ? `/billing/invoices/view?id=${encodeURIComponent(invoiceId)}`
      : memberId
        ? `/members/view?id=${encodeURIComponent(memberId)}`
        : null;

const recordName = ({ paymentId, invoiceId }: Approval) =>
  paymentId ? "Open the payment" : invoiceId ? "Open the invoice" : "Open the member";

const amountOf = ({ amountMinor, currency }: Approval) =>
  amountMinor !== null && currency ? formatMoneyMinor(amountMinor, currency) : null;

const nameOf = (approval: Approval) =>
  [KIND_NAMES[approval.kind], amountOf(approval), approval.personName].filter(Boolean).join(", ");

function ApprovalRow({
  approval,
  onAsk,
}: {
  approval: Approval;
  onAsk: (decision: "approve" | "decline", approval: Approval) => void;
}) {
  const timeZone = useBranchTimeZone();
  const { status, requestedByMe } = approval;
  const href = recordHref(approval);
  const amount = amountOf(approval);
  return (
    <li
      className="flex flex-wrap items-start justify-between gap-3 py-4 first:pt-0 last:pb-0"
      aria-label={nameOf(approval)}
    >
      <div className="min-w-0 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {KIND_NAMES[approval.kind]}
          {amount ? <span className="tabular-nums">{amount}</span> : null}
          {status === "waiting" ? null : (
            <StatusBadge tone={status === "approved" ? "active" : "neutral"} label={status} />
          )}
        </p>
        <p>{[approval.about, approval.personName].filter(Boolean).join(" · ")}</p>
        {approval.reason ? <p>Reason: {approval.reason}</p> : null}
        <p className="text-xs text-[var(--color-text-secondary)]">
          Asked for by {requestedByMe ? "you" : (approval.requestedByName ?? "somebody who left")},{" "}
          {formatDateTime(approval.createdAt, timeZone)}, {approval.branchName ?? "whole organization"}
        </p>
        {approval.decidedAt ? (
          <p className="text-xs text-[var(--color-text-secondary)]">
            Decided by {approval.decidedByName ?? "somebody who left"}, {formatDateTime(approval.decidedAt, timeZone)}
          </p>
        ) : null}
        {href ? (
          <Link href={href} className="inline-block text-xs underline">
            {recordName(approval)}
          </Link>
        ) : null}
      </div>
      {status === "waiting" ? (
        <div className="flex flex-wrap gap-2">
          {approval.canApprove ? (
            <Button type="button" size="sm" onClick={() => onAsk("approve", approval)}>
              Approve
            </Button>
          ) : null}
          {approval.canApprove || requestedByMe ? (
            <Button type="button" size="sm" variant="secondary" onClick={() => onAsk("decline", approval)}>
              {requestedByMe ? "Take it back" : "Decline"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The requests, with what the person looking at them can do about each. */
export function ApprovalList({
  items,
  onDecided,
  onProblem,
}: {
  items: readonly Approval[];
  onDecided: (message: string, invitation: ApprovalDecided["invitation"]) => Promise<void>;
  onProblem: (message: string) => void;
}) {
  const { apiFetch } = useSession();
  const [asking, setAsking] = useState<{ decision: "approve" | "decline"; approval: Approval } | null>(null);
  const approval = asking?.approval;
  const own = approval?.requestedByMe === true;
  const close = () => setAsking(null);
  return (
    <>
      <ul className="divide-y divide-[var(--color-border)]">
        {items.map((item) => (
          <ApprovalRow
            key={item.id}
            approval={item}
            onAsk={(decision, chosen) => setAsking({ decision, approval: chosen })}
          />
        ))}
      </ul>
      {approval && asking.decision === "approve" ? (
        <ConfirmedForm
          idPrefix="approve"
          title={`Approve: ${KIND_NAMES[approval.kind].toLowerCase()}`}
          description={`${[amountOf(approval), approval.about, approval.personName].filter(Boolean).join(", ")}. It is done at once, in the name of the person who asked, with you as the second person.`}
          submitLabel="Approve"
          danger={approval.kind === "refund" || approval.kind === "void"}
          onClose={close}
          onSubmit={async (stepUp) => {
            if (approval.kind === "refund") {
              const decided = await decideRefund(apiFetch, approval.id, "approve", stepUp);
              close();
              await onDecided(refundOutcome(decided), null);
              return;
            }
            const { invitation } = await decideApproval(apiFetch, approval.id, "approve", stepUp);
            close();
            await onDecided("Approved. It is done.", invitation);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={asking?.decision === "decline"}
        onOpenChange={(open) => !open && close()}
        title={own ? "Take this request back?" : "Decline this request?"}
        description={approval ? nameOf(approval) : ""}
        consequence="Nothing changes. It can be asked for again."
        confirmLabel={own ? "Take it back" : "Decline"}
        onConfirm={async () => {
          if (!approval) return;
          try {
            await (approval.kind === "refund" ? decideRefund : decideApproval)(apiFetch, approval.id, "decline");
            close();
            await onDecided(own ? "You took the request back." : "You declined the request.", null);
          } catch (cause) {
            close();
            onProblem(cause instanceof Error ? cause.message : "That could not be saved. Try again.");
          }
        }}
      />
    </>
  );
}
