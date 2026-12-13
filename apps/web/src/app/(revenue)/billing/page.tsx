"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Download, FileText, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { MemberCombobox } from "@/components/members/member-combobox";
import { cn } from "@/lib/utils";

interface ServerInvoiceRow {
  id: string;
  number: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
}

interface ServerPaymentRow {
  id: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  amountMinor: number;
  refundedMinor: number;
  allocatedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  externalReference: string | null;
}

type InvoiceTab = "outstanding" | "paid" | "all";

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card (POS)",
  bank_transfer: "Bank transfer",
  other: "Other",
};

function InvoiceTone(status: string) {
  if (status === "paid") return "active" as const;
  if (status === "partially_paid") return "warning" as const;
  if (status === "void") return "neutral" as const;
  return "danger" as const;
}

function ServerBillingView() {
  const { user, authenticated, apiFetch } = useSession();
  const isManagement = user?.role === "owner" || user?.role === "manager";
  const { getSectionView } = useCustomization();
  const bilView = getSectionView("billing");
  const [invoices, setInvoices] = useState<ServerInvoiceRow[]>([]);
  const [nextInvCursor, setNextInvCursor] = useState<string | null>(null);
  const [loadingMoreInv, setLoadingMoreInv] = useState(false);
  const [payments, setPayments] = useState<ServerPaymentRow[]>([]);
  const [nextPayCursor, setNextPayCursor] = useState<string | null>(null);
  const [loadingMorePay, setLoadingMorePay] = useState(false);
  const [currency, setCurrency] = useState("INR");
  const [branchOutstandingMinor, setBranchOutstandingMinor] = useState<number | null>(null);
  const [memberId, setMemberId] = useState("");
  const [amountRupees, setAmountRupees] = useState("1000");
  const [method, setMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [extRef, setExtRef] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const tab: InvoiceTab =
    manualTab ?? (bilView.defaultFilter === "paid" || bilView.defaultFilter === "all" ? bilView.defaultFilter : "outstanding");
  const [searchInv, setSearchInv] = useState("");
  const [debouncedSearchInv, setDebouncedSearchInv] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchInv(searchInv.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInv]);

  const loadBilling = useCallback(async () => {
    try {
      const invQs = new URLSearchParams({ limit: String(bilView.pageSize), status: tab });
      if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
      const [i, p, ov] = await Promise.all([
        apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(`/api/v1/invoices?${invQs.toString()}`),
        apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(`/api/v1/payments?limit=${bilView.pageSize}`),
        apiFetch<{ currency: string; outstandingMinor?: number }>("/api/v1/overview"),
      ]);
      setInvoices(i.data.items);
      setNextInvCursor(i.data.nextCursor ?? null);
      setPayments(p.data.items);
      setNextPayCursor(p.data.nextCursor ?? null);
      setCurrency(ov.data.currency);
      if (typeof ov.data.outstandingMinor === "number") setBranchOutstandingMinor(ov.data.outstandingMinor);
    } catch {
      // ignore
    }
  }, [apiFetch, bilView.pageSize, debouncedSearchInv, tab]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const invQs = new URLSearchParams({ limit: String(bilView.pageSize), status: tab });
    if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
    Promise.all([
      apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(`/api/v1/invoices?${invQs.toString()}`),
      apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(`/api/v1/payments?limit=${bilView.pageSize}`),
      apiFetch<{ currency: string; outstandingMinor?: number }>("/api/v1/overview"),
    ])
      .then(([i, p, ov]) => {
        if (!active) return;
        setInvoices(i.data.items);
        setNextInvCursor(i.data.nextCursor ?? null);
        setPayments(p.data.items);
        setNextPayCursor(p.data.nextCursor ?? null);
        setCurrency(ov.data.currency);
        if (typeof ov.data.outstandingMinor === "number") setBranchOutstandingMinor(ov.data.outstandingMinor);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, bilView.pageSize, debouncedSearchInv, tab]);

  const loadMoreInvoices = async () => {
    if (!nextInvCursor || loadingMoreInv) return;
    setLoadingMoreInv(true);
    try {
      const invQs = new URLSearchParams({
        limit: String(bilView.pageSize),
        status: tab,
        cursor: nextInvCursor,
      });
      if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
      const { data } = await apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(
        `/api/v1/invoices?${invQs.toString()}`,
      );
      setInvoices((prev) => [...prev, ...data.items]);
      setNextInvCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMoreInv(false);
    }
  };

  const loadMorePayments = async () => {
    if (!nextPayCursor || loadingMorePay) return;
    setLoadingMorePay(true);
    try {
      const payQs = new URLSearchParams({
        limit: String(bilView.pageSize),
        cursor: nextPayCursor,
      });
      const { data } = await apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(
        `/api/v1/payments?${payQs.toString()}`,
      );
      setPayments((prev) => [...prev, ...data.items]);
      setNextPayCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMorePay(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!memberId) {
      setFeedback("Select a member from the search list first.");
      return;
    }
    const amountMinor = Math.round(Number(amountRupees) * 100);
    try {
      const { data } = await apiFetch<{ payment: { amountMinor: number; currency: string; unallocatedMinor: number } }>(
        "/api/v1/payments",
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: {
            memberId,
            amountMinor,
            currency,
            method,
            receivedAt: null,
            externalReference: extRef.trim() || null,
            allocations: null,
          },
        },
      );
      setExtRef("");
      setFeedback(
        `Recorded payment (${formatMoneyMinor(data.payment.amountMinor, data.payment.currency)}). Unallocated credit: ${formatMoneyMinor(data.payment.unallocatedMinor, data.payment.currency)}.`,
      );
      await loadBilling();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Payment failed.");
    }
  };

  const outstandingInvoices = invoices.filter((i) => i.status !== "void" && i.outstandingMinor > 0);
  const outstandingMinor = branchOutstandingMinor ?? outstandingInvoices.reduce((s, i) => s + i.outstandingMinor, 0);
  const paymentsReceivedMinor = payments.reduce((s, p) => s + (p.amountMinor - p.refundedMinor), 0);
  const totalBilledMinor = Math.max(
    outstandingMinor + paymentsReceivedMinor,
    invoices.filter((i) => i.status !== "void").reduce((s, i) => s + i.totalMinor, 0),
  );
  const collectionPct = totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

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
        title="Billing"
        subtitle="Track what is owed and reconcile payments received. Recorded manually. Not verified by a bank or payment provider."
        actions={
          <div className="flex flex-wrap gap-2">
            <ViewCustomizer
              sectionKey="billing"
              title="Billing"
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
                <Link href="/reports">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export invoices</span>
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      {/* Unified 3-column KPI strip */}
      <section
        aria-label="Billing summary"
        className="glass-panel grid grid-cols-1 divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Outstanding balance</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {formatMoneyMinor(outstandingMinor, currency)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
            {outstandingInvoices.length} unpaid invoices
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Payments received</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {formatMoneyMinor(paymentsReceivedMinor, currency)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">All recorded payments</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Collection rate</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {collectionPct}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">By invoice amount</p>
        </div>
      </section>

      {/* Invoices Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1 text-xs font-medium">
            {(
              [
                { id: "outstanding", label: "Outstanding" },
                { id: "paid", label: "Paid" },
                { id: "all", label: "All invoices" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setManualTab(opt.id)}
                className={cn(
                  "min-h-9 rounded-md px-3 py-1.5 transition-colors",
                  tab === opt.id
                    ? "bg-[var(--color-bg-surface)] font-semibold text-[var(--color-text-primary)] shadow-xs"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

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
              className="min-h-11 w-full rounded-lg border border-[var(--color-border)] py-1.5 pr-3 pl-8 text-xs"
            />
          </div>
        </div>

        <div tabIndex={0} role="region" aria-label="Invoices table" className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <th className="py-2.5 pr-4 font-medium">Invoice</th>
                <th className="py-2.5 pr-4 font-medium">Member</th>
                {!bilView.hiddenColumns.includes("issueDate") ? (
                  <th className="py-2.5 pr-4 font-medium">Issue date</th>
                ) : null}
                {!bilView.hiddenColumns.includes("status") ? (
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                ) : null}
                {!bilView.hiddenColumns.includes("amount") ? (
                  <th className="py-2.5 pr-4 text-right font-medium">Amount</th>
                ) : null}
                <th className="relative py-2.5 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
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
                    className="py-6 text-center text-xs text-[var(--color-text-secondary)]"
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
                  const cellPad = bilView.density === "compact" ? "py-1.5" : "py-3";
                  return (
                    <tr key={inv.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                      <td className={cn("pr-4", cellPad)}>
                        <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--color-text-primary)]">
                          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                          {inv.number}
                        </span>
                      </td>
                      <td className={cn("pr-4 font-medium text-[var(--color-text-primary)]", cellPad)}>{memberName}</td>
                      {!bilView.hiddenColumns.includes("issueDate") ? (
                        <td className={cn("tabular-nums pr-4 text-xs text-[var(--color-text-secondary)]", cellPad)}>
                          {inv.issueDate}
                        </td>
                      ) : null}
                      {!bilView.hiddenColumns.includes("status") ? (
                        <td className={cn("pr-4", cellPad)}>
                          <StatusBadge
                            tone={InvoiceTone(inv.status)}
                            label={inv.status === "open" ? "Pending" : inv.status.replace("_", " ")}
                          />
                        </td>
                      ) : null}
                      {!bilView.hiddenColumns.includes("amount") ? (
                        <td className={cn("tabular-nums pr-4 text-right font-semibold text-[var(--color-text-primary)]", cellPad)}>
                          {formatMoneyMinor(
                            inv.outstandingMinor > 0 ? inv.outstandingMinor : inv.totalMinor,
                            inv.currency,
                          )}
                        </td>
                      ) : null}
                      <td className={cn("text-right", cellPad)}>
                        <Link
                          href={`/billing/invoices/${inv.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                        >
                          <span>View invoice</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {nextInvCursor ? (
          <div className="flex justify-center border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant="secondary" size="sm" loading={loadingMoreInv} onClick={() => void loadMoreInvoices()}>
              Load more invoices
            </Button>
          </div>
        ) : null}
      </Card>

      {/* Record Manual Payment + Payments Log */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="space-y-4 lg:col-span-3">
          <div>
            <CardTitle>Record manual payment</CardTitle>
            <p className="mt-1 text-xs font-medium text-[var(--color-warning-text)]">
              Recorded manually. Not verified by a bank or payment provider.
            </p>
          </div>

          <form onSubmit={handleRecordPayment} className="grid gap-3 sm:grid-cols-2">
            <MemberCombobox
              id="bil-payment-member"
              label="Member"
              required
              value={memberId}
              onChange={(nextId) => setMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
              className="sm:col-span-2"
            />

            <input
              aria-label={`Amount in ${currency}`}
              type="number"
              min="1"
              step="0.01"
              required
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              placeholder={`Amount (${currency})`}
              className="min-h-11 w-full min-w-0 rounded-lg border border-[var(--color-border)] px-3 text-sm"
            />

            <select
              aria-label="Payment method"
              value={method}
              onChange={(e) => setMethod(e.target.value as DemoPayment["method"])}
              className="min-h-11 w-full min-w-0 rounded-lg border border-[var(--color-border)] px-3 text-sm"
            >
              <option value="cash">Cash</option>
              <option value="upi_manual">UPI (manual)</option>
              <option value="card_manual">Card (manual)</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="other">Other</option>
            </select>

            <div className="flex min-w-0 gap-2">
              <input
                aria-label="External reference"
                value={extRef}
                onChange={(e) => setExtRef(e.target.value)}
                placeholder="Ref (optional)"
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
              <Button type="submit" className="shrink-0">Record</Button>
            </div>
          </form>

          {feedback ? (
            <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs">
              {feedback}
            </p>
          ) : null}
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          <CardTitle>Manual Payments ({payments.length})</CardTitle>
          {payments.length === 0 ? (
            <p className="py-4 text-xs text-[var(--color-text-secondary)]">No manual payments recorded yet.</p>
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
                      <Link href={`/billing/payments/${pay.id}`} className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline">
                        {memberName}
                      </Link>
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">
                        {PAYMENT_METHOD_LABELS[pay.method] ?? pay.method.replaceAll("_", " ")} · {pay.externalReference ?? "No ref"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                      <p className="tabular-nums text-[var(--color-text-secondary)]">
                        Unalloc: {formatMoneyMinor(pay.unallocatedMinor, pay.currency)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {nextPayCursor ? (
            <div className="flex justify-center border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" size="sm" loading={loadingMorePay} onClick={() => void loadMorePayments()}>
                Load more payments
              </Button>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

function DemoBillingView() {
  const { state, getInvoiceOutstandingMinor, getPaymentUnallocatedMinor, recordPayment } = useDemoStore();
  const { prefs } = useCustomization();
  const bilView = prefs.views.billing;

  const [memberId, setMemberId] = useState(state.members.find((m) => m.status !== "anonymized")?.id ?? "");
  const [amountRupees, setAmountRupees] = useState("1000");
  const [method, setMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [extRef, setExtRef] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const defaultTab = bilView.defaultFilter;
  const tab = useMemo<InvoiceTab>(
    () => manualTab ?? (defaultTab === "paid" || defaultTab === "all" ? defaultTab : "outstanding"),
    [manualTab, defaultTab],
  );
  const [searchInv, setSearchInv] = useState("");

  const handleRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = Math.round(Number(amountRupees) * 100);
    const res = recordPayment({
      memberId,
      amountMinor,
      method,
      externalReference: extRef || null,
    });
    setFeedback(
      res.ok && res.data
        ? `Recorded demo payment (${formatMoneyMinor(res.data.amountMinor, res.data.currency)}). Auto-allocated to oldest open invoice(s).`
        : res.error ?? "Payment failed.",
    );
    if (res.ok) setExtRef("");
  };

  const outstandingInvoices = state.invoices.filter(
    (inv) => inv.status !== "void" && getInvoiceOutstandingMinor(inv.id) > 0,
  );
  const outstandingMinor = outstandingInvoices.reduce((s, inv) => s + getInvoiceOutstandingMinor(inv.id), 0);
  const paymentsReceivedMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) -
    state.refunds.reduce((s, r) => s + r.amountMinor, 0);
  const totalBilledMinor = state.invoices
    .filter((i) => i.status !== "void")
    .reduce((s, i) => s + i.totalMinor, 0);
  const collectionPct = totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing"
        subtitle="Track what is owed and reconcile payments received. Demo payment — not verified by a bank or payment provider."
        actions={
          <ViewCustomizer
            sectionKey="billing"
            title="Billing"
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
        }
      />

      <section
        aria-label="Billing summary"
        className="glass-panel grid grid-cols-1 divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Outstanding balance</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {formatMoneyMinor(outstandingMinor, state.branch.currency)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
            {outstandingInvoices.length} unpaid invoices
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Payments received</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {formatMoneyMinor(paymentsReceivedMinor, state.branch.currency)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">All recorded payments</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Collection rate</p>
          <p className="font-display tabular-nums mt-2 text-2xl font-bold text-[var(--color-text-primary)]">
            {collectionPct}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">By invoice amount</p>
        </div>
      </section>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1 text-xs font-medium">
            {(
              [
                { id: "outstanding", label: "Outstanding" },
                { id: "paid", label: "Paid" },
                { id: "all", label: "All invoices" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setManualTab(opt.id)}
                className={cn(
                  "min-h-9 rounded-md px-3 py-1.5 transition-colors",
                  tab === opt.id
                    ? "bg-[var(--color-bg-surface)] font-semibold text-[var(--color-text-primary)] shadow-xs"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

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
              className="min-h-11 w-full rounded-lg border border-[var(--color-border)] py-1.5 pr-3 pl-8 text-xs"
            />
          </div>
        </div>

        <div tabIndex={0} role="region" aria-label="Invoices table" className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <th className="py-2.5 pr-4 font-medium">Invoice</th>
                <th className="py-2.5 pr-4 font-medium">Member</th>
                {!bilView.hiddenColumns.includes("issueDate") ? (
                  <th className="py-2.5 pr-4 font-medium">Issue date</th>
                ) : null}
                {!bilView.hiddenColumns.includes("status") ? (
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                ) : null}
                {!bilView.hiddenColumns.includes("amount") ? (
                  <th className="py-2.5 pr-4 text-right font-medium">Amount</th>
                ) : null}
                <th className="relative py-2.5 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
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
                    className="py-6 text-center text-xs text-[var(--color-text-secondary)]"
                  >
                    No invoices match this filter.
                  </td>
                </tr>
              ) : (
                filteredInvoices.slice(0, bilView.pageSize).map((inv) => {
                const member = state.members.find((m) => m.id === inv.memberId);
                const outstanding = getInvoiceOutstandingMinor(inv.id);
                const cellPad = bilView.density === "compact" ? "py-1.5" : "py-3";
                return (
                  <tr key={inv.id} className="hover:bg-[var(--color-bg-subtle)]/50">
                    <td className={cn("pr-4", cellPad)}>
                      <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--color-text-primary)]">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        {inv.number}
                      </span>
                    </td>
                    <td className={cn("pr-4 font-medium text-[var(--color-text-primary)]", cellPad)}>
                      {member ? `${member.firstName} ${member.lastName}` : inv.memberId}
                    </td>
                    {!bilView.hiddenColumns.includes("issueDate") ? (
                      <td className={cn("tabular-nums pr-4 text-xs text-[var(--color-text-secondary)]", cellPad)}>
                        {inv.issueDate}
                      </td>
                    ) : null}
                    {!bilView.hiddenColumns.includes("status") ? (
                      <td className={cn("pr-4", cellPad)}>
                        <StatusBadge
                          tone={InvoiceTone(inv.status)}
                          label={inv.status === "open" ? "Pending" : inv.status.replace("_", " ")}
                        />
                      </td>
                    ) : null}
                    {!bilView.hiddenColumns.includes("amount") ? (
                      <td className={cn("tabular-nums pr-4 text-right font-semibold text-[var(--color-text-primary)]", cellPad)}>
                        {formatMoneyMinor(outstanding > 0 ? outstanding : inv.totalMinor, inv.currency)}
                      </td>
                    ) : null}
                    <td className={cn("text-right", cellPad)}>
                      <Link
                        href={`/billing/invoices/${inv.id}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                      >
                        <span>View invoice</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="space-y-4 lg:col-span-3">
          <div>
            <CardTitle>Record manual payment (Demo)</CardTitle>
            <p className="mt-1 text-xs font-medium text-[var(--color-warning-text)]">
              Demo payment — not a real transaction. Recorded manually. Not verified by a bank or payment provider.
            </p>
          </div>

          <form onSubmit={handleRecordPayment} className="grid gap-3 sm:grid-cols-2">
            <MemberCombobox
              id="demo-bill-mem"
              label="Member"
              value={memberId}
              onChange={(nextId) => setMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
              localOptions={state.members
                .filter((m) => m.status !== "anonymized")
                .map((m) => ({
                  id: m.id,
                  memberCode: m.memberCode,
                  displayName: `${m.firstName} ${m.lastName}`,
                  phone: m.phone,
                  accessStatus: m.status,
                }))}
            />

            <input
              aria-label={`Amount in ${state.branch.currency}`}
              type="number"
              min="1"
              step="0.01"
              required
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              placeholder={`Amount (${state.branch.currency})`}
              className="min-h-11 rounded-lg border border-[var(--color-border)] px-3 text-sm"
            />

            <select
              aria-label="Payment method"
              value={method}
              onChange={(e) => setMethod(e.target.value as DemoPayment["method"])}
              className="min-h-11 rounded-lg border border-[var(--color-border)] px-3 text-sm"
            >
              <option value="cash">Cash</option>
              <option value="upi_manual">UPI (manual)</option>
              <option value="card_manual">Card (manual)</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="other">Other</option>
            </select>

            <div className="flex gap-2">
              <input
                aria-label="External reference"
                value={extRef}
                onChange={(e) => setExtRef(e.target.value)}
                placeholder="Ref (optional)"
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
              <Button type="submit">Record</Button>
            </div>
          </form>

          {feedback ? (
            <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs">
              {feedback}
            </p>
          ) : null}
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          <CardTitle>Manual Payments ({state.payments.length})</CardTitle>
          {state.payments.length === 0 ? (
            <p className="py-4 text-xs text-[var(--color-text-secondary)]">No manual payments recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {state.payments.map((pay) => {
                const member = state.members.find((m) => m.id === pay.memberId);
                const unalloc = getPaymentUnallocatedMinor(pay.id);
                return (
                  <li key={pay.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/billing/payments/${pay.id}`} className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline">
                        {member ? `${member.firstName} ${member.lastName}` : pay.memberId}
                      </Link>
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">
                        {PAYMENT_METHOD_LABELS[pay.method] ?? pay.method.replaceAll("_", " ")} · {pay.externalReference ?? "No ref"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                      <p className="tabular-nums text-[var(--color-text-secondary)]">
                        Unalloc: {formatMoneyMinor(unalloc, pay.currency)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function BillingPage() {
  return isDemoMode() ? <DemoBillingView /> : <ServerBillingView />;
}
