"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CreditCard, Download, FileText, HandCoins, Search } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { formatMoneyMinor, formatStatus, formatDate } from "@/shared/lib/format";
import { useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { useApiPages, useApiRead, type ApiRead } from "@/shared/api/use-api-read";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import type { InvoiceTab } from "./shared";
import { PAYMENT_METHOD_LABELS } from "../../lib/payment-methods";
import { listInvoices, listPayments } from "../../api/ledger";
import { SegmentedControl } from "@/shared/ui/segmented-control";

export function ServerBillingView() {
  const { user } = useSession();
  const isManagement = user?.role === "owner" || user?.role === "manager";
  const { getSectionView } = useCustomization();
  const bilView = getSectionView("billing");
  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const tab: InvoiceTab =
    manualTab ??
    (bilView.defaultFilter === "paid" || bilView.defaultFilter === "all" ? bilView.defaultFilter : "outstanding");
  const [searchInv, setSearchInv] = useState("");
  const [debouncedSearchInv, setDebouncedSearchInv] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchInv(searchInv.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInv]);

  // Three independent reads. Switching the tab or searching reads invoices only; totals and payments stay.
  const invoiceRead = useApiPages(
    `billing/invoices/${tab}/${bilView.pageSize}/${debouncedSearchInv}`,
    (api, cursor) => listInvoices(api, { limit: bilView.pageSize, status: tab, q: debouncedSearchInv, cursor }),
    "Could not load the invoices.",
    { keepPrevious: true },
  );
  const paymentRead = useApiPages(
    `billing/payments/${bilView.pageSize}`,
    (api, cursor) => listPayments(api, { limit: bilView.pageSize, cursor }),
    "Could not load the payments.",
  );
  const totals = useApiRead("billing/totals", getBranchOverview, "Could not load the outstanding balance.");
  const invoices = invoiceRead.items;
  const payments = paymentRead.items;
  const profile = useBranchProfile();
  const currency = totals.data?.currency ?? profile.currency;

  const outstandingMinor = totals.data?.outstandingMinor ?? 0;
  const paymentsReceivedMinor = payments.reduce((s, p) => s + (p.amountMinor - p.refundedMinor), 0);
  const totalBilledMinor = Math.max(
    outstandingMinor + paymentsReceivedMinor,
    invoices.filter((i) => i.status !== "void").reduce((s, i) => s + i.totalMinor, 0),
  );
  const collectionPct =
    totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

  const filteredInvoices = useMemo(() => {
    const q = searchInv.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (!q) return true;
      const memberLabel = `${inv.memberName ?? ""} ${inv.memberCode ?? ""}`.toLowerCase();
      return inv.number.toLowerCase().includes(q) || memberLabel.includes(q);
    });
  }, [invoices, searchInv]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments & invoices"
        subtitle="Track what is owed and the payments received. Online payments are confirmed by Razorpay; the rest are recorded by the desk."
        actions={
          <div className="flex flex-wrap gap-2">
            <ViewCustomizer
              sectionKey="billing"
              title="Payments & invoices"
              columns={[
                { id: "issueDate", label: "Issue date" },
                { id: "status", label: "Status badge" },
                { id: "amount", label: "Amount" },
              ]}
              filterOptions={[
                { value: "outstanding", label: "Outstanding invoices" },
                { value: "paid", label: "Paid invoices" },
                { value: "all", label: "All invoices" },
              ]}
              onApplyFilter={(f) => setManualTab(f as InvoiceTab)}
            />
            {isManagement ? (
              <Button asChild variant="secondary">
                <Link href="/billing/pay-now">
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>Pay now setup</span>
                </Link>
              </Button>
            ) : null}
            {isManagement ? (
              <Button asChild variant="secondary">
                <Link href="/reports">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export invoices</span>
                </Link>
              </Button>
            ) : null}
            <Button asChild>
              <Link href="/enroll/payment">
                <HandCoins className="h-4 w-4" aria-hidden="true" />
                <span>Collect payment</span>
              </Link>
            </Button>
          </div>
        }
      />

      {/* Unified 3-column KPI strip */}
      <section
        aria-label="Billing summary"
        className="glass-panel grid grid-cols-1 divide-y divide-[var(--color-border)] rounded-2xl border border-[var(--color-border)] @xl:grid-cols-3 @xl:divide-x @xl:divide-y-0"
      >
        <Kpi
          label="Outstanding balance"
          reads={[totals]}
          value={formatMoneyMinor(outstandingMinor, currency)}
          detail={`${totals.data?.openInvoicesCount ?? 0} unpaid invoices`}
        />
        <Kpi
          label="Payments received"
          reads={[paymentRead]}
          value={formatMoneyMinor(paymentsReceivedMinor, currency)}
          detail={paymentRead.hasMore ? "Payments loaded below (newest first)" : "All recorded payments"}
        />
        <Kpi
          label="Collection rate"
          reads={[totals, paymentRead, invoiceRead]}
          value={`${collectionPct}%`}
          detail={`${formatMoneyMinor(paymentsReceivedMinor, currency)} received of ${formatMoneyMinor(totalBilledMinor, currency)} billed${paymentRead.hasMore ? " (payments loaded below)" : ""}`}
        />
      </section>

      {/* Invoices Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            label="Invoices shown"
            value={tab}
            options={[
              { value: "outstanding", label: "Outstanding" },
              { value: "paid", label: "Paid" },
              { value: "all", label: "All invoices" },
            ]}
            onChange={setManualTab}
          />

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Search invoices by member"
              value={searchInv}
              onChange={(e) => setSearchInv(e.target.value)}
              placeholder="Search invoices by member"
              className="field field-sm w-full pr-3 pl-8"
            />
          </div>
        </div>

        <ReadSection read={invoiceRead} label="invoices" placeholderClassName="min-h-64">
          {() => (
            <div tabIndex={0} role="region" aria-label="Invoices table" className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Member</th>
                    {!bilView.hiddenColumns.includes("issueDate") ? <th>Issue date</th> : null}
                    {!bilView.hiddenColumns.includes("status") ? <th>Status</th> : null}
                    {!bilView.hiddenColumns.includes("amount") ? <th className="text-right">Amount</th> : null}
                    <th className="relative text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td
                        colSpan={
                          6 -
                          [
                            bilView.hiddenColumns.includes("issueDate"),
                            bilView.hiddenColumns.includes("status"),
                            bilView.hiddenColumns.includes("amount"),
                          ].filter(Boolean).length
                        }
                        className="text-center text-[var(--color-text-secondary)]"
                      >
                        No invoices match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const memberName = inv.memberName
                        ? inv.memberCode
                          ? `${inv.memberName} (${inv.memberCode})`
                          : inv.memberName
                        : inv.memberId;
                      const cellPad = bilView.density === "compact" ? "py-1.5" : "";
                      return (
                        <tr key={inv.id}>
                          <td className={cellPad}>
                            <span className="inline-flex items-center gap-2 tabular-nums text-xs font-semibold text-[var(--color-text-primary)]">
                              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                              {inv.number}
                            </span>
                          </td>
                          <td className={cn("font-medium text-[var(--color-text-primary)]", cellPad)}>{memberName}</td>
                          {!bilView.hiddenColumns.includes("issueDate") ? (
                            <td className={cn("tabular-nums text-[var(--color-text-secondary)]", cellPad)}>
                              {formatDate(inv.issueDate)}
                            </td>
                          ) : null}
                          {!bilView.hiddenColumns.includes("status") ? (
                            <td className={cellPad}>
                              <StatusBadge {...invoicePaymentStatus(inv.status, inv.outstandingMinor)} />
                            </td>
                          ) : null}
                          {!bilView.hiddenColumns.includes("amount") ? (
                            <td
                              className={cn(
                                "tabular-nums text-right font-semibold text-[var(--color-text-primary)]",
                                cellPad,
                              )}
                            >
                              {formatMoneyMinor(
                                inv.outstandingMinor > 0 ? inv.outstandingMinor : inv.totalMinor,
                                inv.currency,
                              )}
                            </td>
                          ) : null}
                          <td className={cn("text-right", cellPad)}>
                            <Link
                              href={`/billing/invoices/view?id=${inv.id}`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                            >
                              View invoice
                            </Link>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </ReadSection>

        <LoadMore read={invoiceRead} label="Load more invoices" />
      </Card>

      <Card className="space-y-4">
        <CardTitle>Payments{paymentRead.data ? ` (${payments.length})` : ""}</CardTitle>
        <ReadSection read={paymentRead} label="payments">
          {() =>
            payments.length === 0 ? (
              <p className="py-4 text-xs text-[var(--color-text-secondary)]">No payments recorded yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-sm">
                {payments.map((pay) => {
                  const memberName = pay.memberName
                    ? pay.memberCode
                      ? `${pay.memberName} (${pay.memberCode})`
                      : pay.memberName
                    : `${pay.id.slice(0, 12)}...`;
                  return (
                    <li key={pay.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <Link
                          href={`/billing/payments/view?id=${pay.id}`}
                          className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline"
                        >
                          {memberName}
                        </Link>
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {PAYMENT_METHOD_LABELS[pay.method] ?? formatStatus(pay.method)} ·{" "}
                          {pay.externalReference ?? "No ref"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-xs">
                        <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                        {pay.unallocatedMinor > 0 ? (
                          <p className="tabular-nums text-[var(--color-text-secondary)]">
                            {formatMoneyMinor(pay.unallocatedMinor, pay.currency)} in advance
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          }
        </ReadSection>
        <LoadMore read={paymentRead} label="Load more payments" />
      </Card>
    </div>
  );
}

/** A figure that says when it is loading or missing: "₹0 outstanding" must never mean "not loaded". */
function Kpi({
  label,
  reads,
  value,
  detail,
}: {
  label: string;
  reads: Pick<ApiRead<unknown>, "data" | "loading" | "error" | "reload">[];
  value: string;
  detail: string;
}) {
  const missing = reads.filter((read) => read.data === null);
  const failed = reads.filter((read) => read.error !== null);
  return (
    <div className="p-5" aria-busy={missing.some((read) => read.loading)}>
      <p className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</p>
      <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
        {missing.length === 0 ? value : "—"}
      </p>
      <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
        {failed.length > 0 ? (
          <>
            {missing.length === 0 ? "Could not refresh." : "Could not load."}{" "}
            <button
              type="button"
              className="font-semibold text-[var(--color-accent-text)] underline"
              onClick={() => failed.forEach((read) => void read.reload())}
            >
              Try again<span className="sr-only">: {label}</span>
            </button>
          </>
        ) : missing.length > 0 ? (
          "Loading…"
        ) : (
          detail
        )}
      </p>
    </div>
  );
}
