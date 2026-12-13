"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, Printer } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import type { DemoPayment } from "@/demo/types";
import { formatMoneyMinor } from "@/shared/lib/format";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";

interface ServerInvoiceDetail {
  id: string;
  number: string;
  memberId: string;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
  voidReason: string | null;
  lines: { id: string; description: string; quantity: number; amountMinor: number }[];
}


export function ServerInvoiceDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [inv, setInv] = useState<ServerInvoiceDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [payMethod, setPayMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [payReference, setPayReference] = useState("");
  const [paying, setPaying] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`);
      setInv(data);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`)
      .then(({ data }) => {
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
      <div className="space-y-4">
        <PageHeader title="Invoice" backHref="/billing" backLabel="Billing" />
        {loadError ? (
          <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
            {loadError}
          </p>
        ) : (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">Loading invoice...</p>
          </Card>
        )}
      </div>
    );
  }

  const canVoid = (user?.role === "owner" || user?.role === "manager") && inv.status !== "void";
  const canPay = (user?.role === "owner" || user?.role === "manager" || user?.role === "reception") && inv.status !== "void" && inv.outstandingMinor > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`Issue ${inv.issueDate} · Due ${inv.dueDate}`}
        backHref="/billing"
        backLabel="Billing"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={inv.status === "paid" ? "active" : inv.status === "void" ? "neutral" : "warning"} label={inv.status.replaceAll("_", " ")} />
            <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print invoice</span>
            </Button>
            {canPay ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPayMajor((inv.outstandingMinor / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayOpen((v) => !v);
                }}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="secondary">
              <Link href={`/members/${inv.memberId}`}>Member profile →</Link>
            </Button>
            {canVoid ? (
              <Button type="button" size="sm" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      {payOpen && canPay ? (
        <Card className="no-print space-y-3 border border-[var(--color-accent)]/40">
          <CardTitle className="text-base">Pay Invoice {inv.number}</CardTitle>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amountMinor = Math.round(Number(payMajor || "0") * 100);
              if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                setFeedback("Enter a positive payment amount.");
                return;
              }
              setPaying(true);
              try {
                await apiFetch("/api/v1/payments", {
                  method: "POST",
                  idempotencyKey: crypto.randomUUID(),
                  body: {
                    memberId: inv.memberId,
                    amountMinor,
                    currency: inv.currency,
                    method: payMethod,
                    externalReference: payReference.trim() || null,
                    allocations: [{ invoiceId: inv.id, amountMinor: Math.min(amountMinor, inv.outstandingMinor) }],
                  },
                });
                setPayOpen(false);
                setPayReference("");
                setFeedback("Payment recorded! Invoice updated below.");
                await refresh();
              } catch (err) {
                setFeedback(err instanceof ApiProblemError ? err.message : "Payment failed.");
              } finally {
                setPaying(false);
              }
            }}
            className="grid gap-3 sm:grid-cols-4"
          >
            <div>
              <label htmlFor="inv-pay-amt" className="mb-1 block text-xs font-medium">
                Amount ({inv.currency})
              </label>
              <input
                id="inv-pay-amt"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payMajor}
                onChange={(e) => setPayMajor(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="inv-pay-method" className="mb-1 block text-xs font-medium">
                Method
              </label>
              <select
                id="inv-pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as DemoPayment["method"])}
                className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-sm"
              >
                <option value="upi_manual">UPI</option>
                <option value="cash">Cash</option>
                <option value="card_manual">Card (POS)</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="inv-pay-ref" className="mb-1 block text-xs font-medium">
                Reference / UTR
              </label>
              <input
                id="inv-pay-ref"
                placeholder="Optional reference"
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm"
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={paying} className="flex-1">
                {paying ? "Paying..." : "Confirm payment"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Lines &amp; Totals</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {inv.lines.map((line) => (
            <li key={line.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
              <span>
                {line.description} × {line.quantity}
              </span>
              <span className="tabular-nums">{formatMoneyMinor(line.amountMinor, inv.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd className="tabular-nums font-semibold">{formatMoneyMinor(inv.totalMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Net allocated</dt>
            <dd className="tabular-nums">{formatMoneyMinor(inv.allocatedMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Outstanding</dt>
            <dd className="tabular-nums font-bold">{formatMoneyMinor(inv.outstandingMinor, inv.currency)}</dd>
          </div>
        </dl>
      </Card>

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={async () => {
          try {
            await apiFetch(`/api/v1/invoices/${inv.id}/void`, {
              method: "POST",
              body: { reason: voidReason.trim() },
            });
            setVoidOpen(false);
            setVoidReason("");
            setFeedback("Invoice voided.");
            await refresh();
          } catch (err) {
            setVoidOpen(false);
            setFeedback(err instanceof ApiProblemError ? err.message : "Void rejected.");
          }
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason (required)
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
        />
      </ConfirmDialog>
    </div>
  );
}
