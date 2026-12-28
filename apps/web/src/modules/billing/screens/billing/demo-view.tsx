"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { FileText, HandCoins } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor, formatStatus, formatDate, formatDateTime } from "@/shared/lib/format";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import type { InvoiceTab } from "./shared";
import { PAYMENT_METHOD_LABELS } from "../../lib/payment-methods";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField } from "@/shared/ui/filter-bar";

export function DemoBillingView() {
  const { state, getInvoiceOutstandingMinor, getPaymentUnallocatedMinor } = useDemoStore();
  const { prefs } = useCustomization();
  const bilView = prefs.views.billing;

  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const defaultTab = bilView.defaultFilter;
  const tab = useMemo<InvoiceTab>(
    () => manualTab ?? (defaultTab === "paid" || defaultTab === "all" ? defaultTab : "outstanding"),
    [manualTab, defaultTab],
  );
  const [searchInv, setSearchInv] = useState("");

  const outstandingInvoices = state.invoices.filter(
    (inv) => inv.status !== "void" && getInvoiceOutstandingMinor(inv.id) > 0,
  );
  const outstandingMinor = outstandingInvoices.reduce((s, inv) => s + getInvoiceOutstandingMinor(inv.id), 0);
  const paymentsReceivedMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) - state.refunds.reduce((s, r) => s + r.amountMinor, 0);
  const totalBilledMinor = state.invoices.filter((i) => i.status !== "void").reduce((s, i) => s + i.totalMinor, 0);
  const collectionPct =
    totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

  const filteredInvoices = useMemo(() => {
    const q = searchInv.trim().toLowerCase();
    return state.invoices
      .filter((inv) => {
        const out = getInvoiceOutstandingMinor(inv.id);
        if (tab === "outstanding") return inv.status !== "void" && out > 0;
        if (tab === "paid") return inv.status === "paid";
        return true;
      })
      .filter((inv) => {
        if (!q) return true;
        const member = state.members.find((m) => m.id === inv.memberId);
        const name = member ? `${member.firstName} ${member.lastName}`.toLowerCase() : "";
        return inv.number.toLowerCase().includes(q) || name.includes(q);
      });
  }, [getInvoiceOutstandingMinor, searchInv, state.invoices, state.members, tab]);

  const shownInvoices = useShownRows(filteredInvoices, bilView.pageSize);
  const shownPayments = useShownRows(state.payments, bilView.pageSize);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments & invoices"
        subtitle="Track what is owed and reconcile payments received. Demo payment — not verified by a bank or payment provider."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/enroll/payment">
                <HandCoins className="h-4 w-4" aria-hidden="true" />
                <span>Collect payment</span>
              </Link>
            </Button>
          </div>
        }
      />

      <section
        aria-label="Billing summary"
        className="stat-strip grid-cols-2 *:first:col-span-2 @xl:grid-cols-3 @xl:*:first:col-span-1"
      >
        <div className="p-4 @4xl:p-5">
          <p className="text-sm text-[var(--color-text-secondary)]">Outstanding balance</p>
          <p className="stat-value font-display tabular-nums mt-1.5 text-[22px] leading-8 font-semibold @4xl:text-[26px] text-[var(--color-text-primary)]">
            {formatMoneyMinor(outstandingMinor, state.branch.currency)}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            {outstandingInvoices.length} unpaid invoices
          </p>
        </div>
        <div className="p-4 @4xl:p-5">
          <p className="text-sm text-[var(--color-text-secondary)]">Payments received</p>
          <p className="stat-value font-display tabular-nums mt-1.5 text-[22px] leading-8 font-semibold @4xl:text-[26px] text-[var(--color-text-primary)]">
            {formatMoneyMinor(paymentsReceivedMinor, state.branch.currency)}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">All recorded payments</p>
        </div>
        <div className="p-4 @4xl:p-5">
          <p className="text-sm text-[var(--color-text-secondary)]">Collection rate</p>
          <p className="stat-value font-display tabular-nums mt-1.5 text-[22px] leading-8 font-semibold @4xl:text-[26px] text-[var(--color-text-primary)]">
            {collectionPct}%
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            {formatMoneyMinor(paymentsReceivedMinor, state.branch.currency)} received of{" "}
            {formatMoneyMinor(totalBilledMinor, state.branch.currency)} billed (all invoices)
          </p>
        </div>
      </section>

      <Card className="space-y-4">
        <FilterBar
          active={Boolean(searchInv)}
          onClear={() => setSearchInv("")}
          view={
            <ViewCustomizer
              sectionKey="billing"
              title="Payments & invoices"
              columns={[
                { id: "issueDate", label: "Issue date" },
                { id: "dueDate", label: "Due date" },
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
          }
        >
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
          <SearchField label="Search invoices by member" value={searchInv} onChange={setSearchInv} />
        </FilterBar>

        {filteredInvoices.length === 0 ? (
          <NoMatches
            what="invoices"
            empty={tab === "outstanding" ? "Nothing outstanding" : "No invoices here yet"}
            active={Boolean(searchInv)}
            onClear={() => setSearchInv("")}
          />
        ) : (
          <>
            <TableRegion label="Invoices table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Member</th>
                    {!bilView.hiddenColumns.includes("issueDate") ? <th>Issue date</th> : null}
                    {!bilView.hiddenColumns.includes("dueDate") ? <th>Due date</th> : null}
                    {!bilView.hiddenColumns.includes("status") ? <th>Status</th> : null}
                    {!bilView.hiddenColumns.includes("amount") ? <th className="text-right">Amount</th> : null}
                    <th className="text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownInvoices.rows.map((inv) => {
                    const member = state.members.find((m) => m.id === inv.memberId);
                    const outstanding = getInvoiceOutstandingMinor(inv.id);
                    const cellPad = bilView.density === "compact" ? "py-1.5" : "";
                    return (
                      <tr key={inv.id} className="stack-row">
                        <td className={cn("cell-detail", cellPad)}>
                          <span className="inline-flex items-center gap-2 tabular-nums text-xs font-semibold text-[var(--color-text-primary)]">
                            <span className="hidden h-7 w-7 @xl:flex items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            {inv.number}
                          </span>
                        </td>
                        <td className={cn("cell-lead font-medium text-[var(--color-text-primary)]", cellPad)}>
                          {member ? `${member.firstName} ${member.lastName}` : inv.memberId}
                        </td>
                        {!bilView.hiddenColumns.includes("issueDate") ? (
                          <td
                            data-label="Issued"
                            className={cn("cell-note tabular-nums text-[var(--color-text-secondary)]", cellPad)}
                          >
                            {formatDate(inv.issueDate)}
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("dueDate") ? (
                          <td
                            data-label="Due"
                            className={cn("cell-note tabular-nums text-[var(--color-text-secondary)]", cellPad)}
                          >
                            {formatDate(inv.dueDate)}
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("status") ? (
                          <td className={cn("cell-state", cellPad)}>
                            <StatusBadge
                              {...invoicePaymentStatus(inv.status, outstanding, {
                                on: inv.dueDate,
                                today: state.todayGymDay,
                              })}
                            />
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("amount") ? (
                          <td
                            className={cn(
                              "cell-figure tabular-nums text-right font-semibold text-[var(--color-text-primary)]",
                              cellPad,
                            )}
                          >
                            {formatMoneyMinor(outstanding > 0 ? outstanding : inv.totalMinor, inv.currency)}
                          </td>
                        ) : null}
                        <td className={cn("cell-action text-right", cellPad)}>
                          <Link
                            href={`/billing/invoices/view?id=${inv.id}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                          >
                            View invoice
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableRegion>
            <ListFooter {...shownInvoices.footer} label="Show more invoices" />
          </>
        )}
      </Card>

      <Card className="space-y-4">
        <CardTitle>Payments ({state.payments.length})</CardTitle>
        {state.payments.length === 0 ? (
          <p className="py-4 text-xs text-[var(--color-text-secondary)]">No payments recorded yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {shownPayments.rows.map((pay) => {
              const member = state.members.find((m) => m.id === pay.memberId);
              const unalloc = getPaymentUnallocatedMinor(pay.id);
              return (
                <li key={pay.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link
                      href={`/billing/payments/view?id=${pay.id}`}
                      className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      {member ? `${member.firstName} ${member.lastName}` : pay.memberId}
                    </Link>
                    <p className="truncate text-xs text-[var(--color-text-secondary)]">
                      {formatDateTime(pay.receivedAt, state.branch.timeZone)} ·{" "}
                      {PAYMENT_METHOD_LABELS[pay.method] ?? formatStatus(pay.method)} · {pay.externalReference || "—"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                    {unalloc > 0 ? (
                      <p className="tabular-nums text-[var(--color-text-secondary)]">
                        Unallocated {formatMoneyMinor(unalloc, pay.currency)}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <ListFooter {...shownPayments.footer} label="Show more payments" />
      </Card>
    </div>
  );
}
