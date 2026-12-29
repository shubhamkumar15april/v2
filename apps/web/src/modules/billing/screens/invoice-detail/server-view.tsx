"use client";

import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { waitingText } from "@/shared/api/approvals";
import { CreditCard, Printer } from "lucide-react";
import { printDocument } from "@/shared/lib/print-document";
import { PageHeader } from "@/shared/layout/page-header";
import { Button } from "@/shared/ui/button";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { useBranchTimeZone, useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getInvoice, recordPayment, voidInvoice, type InvoiceDetail as ServerInvoiceDetail } from "../../api/ledger";
import { RequiredMark } from "@/shared/ui/required-mark";
import { InvoiceDocument, InvoicePaymentForm, isCollectable } from "./shared";
import { LoadingCard } from "@/shared/ui/loading-card";
import { Notice } from "@/shared/ui/notice";
import { Toast } from "@/shared/ui/toast";

export function ServerInvoiceDetailView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const can = useCan();
  const timeZone = useBranchTimeZone();
  const today = useBranchToday();
  const [inv, setInv] = useState<ServerInvoiceDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  // Null until the desk opens or closes it: an online payment that still waits opens the panel by itself.
  const [payChoice, setPayChoice] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInv(await getInvoice(apiFetch, id));
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void getInvoice(apiFetch, id)
      .then((data) => {
        if (active) {
          setInv(data);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load invoice.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!inv) {
    return (
      <div className="space-y-6">
        <PageHeader title="Invoice" backHref="/billing" />
        {loadError ? <Notice tone="error">{loadError}</Notice> : <LoadingCard label="invoice" />}
      </div>
    );
  }

  const canVoid = can("invoices.void") && inv.status !== "void";
  const canPay = can("payments.collect") && isCollectable(inv);
  const payOpen = canPay && (payChoice ?? inv.onlinePayment !== null);
  const paid = async () => {
    setPayChoice(false);
    setProblem(null);
    setFeedback("Payment recorded. The invoice below is updated.");
    await refresh();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`${inv.memberName ?? "Member"} · Issued ${formatDate(inv.issueDate, timeZone)} · Due ${formatDate(inv.dueDate, timeZone)}`}
        breadcrumbs={[{ label: "Payments & invoices", href: "/billing" }, { label: inv.number }]}
        status={<StatusBadge {...invoicePaymentStatus(inv.status, inv.outstandingMinor, { on: inv.dueDate, today })} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => printDocument(`Invoice ${inv.number}`)}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print or save PDF</span>
            </Button>
            {canPay ? (
              <Button type="button" size="sm" onClick={() => setPayChoice(!payOpen)}>
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="secondary">
              <Link href={`/members/view?id=${inv.memberId}`}>Member profile</Link>
            </Button>
            {canVoid ? (
              <Button type="button" size="sm" variant="dangerOutline" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      <Notice tone="error">{problem}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {payOpen ? (
        <InvoicePaymentForm
          idPrefix="inv-pay"
          invoiceNumber={inv.number}
          currency={inv.currency}
          outstandingMinor={inv.outstandingMinor}
          online={{ invoices: [inv], waiting: inv.onlinePayment, onPaid: () => void paid() }}
          onCancel={() => {
            setPayChoice(false);
            void refresh();
          }}
          onSubmit={async ({ amountMinor, method, externalReference }) => {
            try {
              await recordPayment(apiFetch, {
                memberId: inv.memberId,
                amountMinor,
                currency: inv.currency,
                method,
                externalReference,
                allocations: [{ invoiceId: inv.id, amountMinor: Math.min(amountMinor, inv.outstandingMinor) }],
              });
            } catch (err) {
              return err instanceof ApiProblemError ? err.message : "Payment failed.";
            }
            await paid();
            return null;
          }}
        />
      ) : null}

      <InvoiceDocument invoice={inv} />

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={async () => {
          try {
            const waits = await voidInvoice(apiFetch, inv.id, inv.version, voidReason.trim());
            setVoidOpen(false);
            setVoidReason("");
            setProblem(null);
            setFeedback(waits ? waitingText(waits) : "Invoice voided.");
            await refresh();
          } catch (err) {
            setVoidOpen(false);
            setProblem(err instanceof ApiProblemError ? err.message : "Void rejected.");
          }
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason
          <RequiredMark />
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="field w-full"
        />
      </ConfirmDialog>
    </div>
  );
}
