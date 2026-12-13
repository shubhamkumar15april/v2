"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";

interface ExpenseRow {
  id: string;
  category: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  supplier: string;
  reference: string | null;
  reversesExpenseId: string | null;
  reversalReason: string | null;
}

export default function ExpensesPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const expView = prefs.views.expenses;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const entryFilter = filterOverride ?? expView.defaultFilter;
  const [items, setItems] = useState<ExpenseRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [netTotalMinor, setNetTotalMinor] = useState(0);
  const [category, setCategory] = useState("Utilities");
  const [amountMajor, setAmountMajor] = useState("500");
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [supplier, setSupplier] = useState("");
  const [reference, setReference] = useState("");
  const [voidTarget, setVoidTarget] = useState<ExpenseRow | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(expView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: ExpenseRow[]; netTotalMinor: number; nextCursor?: string | null }>(
        `/api/v1/expenses?${qs.toString()}`,
      );
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setNetTotalMinor(data.netTotalMinor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
    }
  }, [apiFetch, authenticated, debouncedSearch, demo, expView.pageSize]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(expView.pageSize), cursor: nextCursor });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: ExpenseRow[]; nextCursor?: string | null }>(
        `/api/v1/expenses?${qs.toString()}`,
      );
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more expenses.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ limit: String(expView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: ExpenseRow[]; netTotalMinor: number; nextCursor?: string | null }>(
      `/api/v1/expenses?${qs.toString()}`,
    )
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        setNetTotalMinor(data.netTotalMinor);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, expView.pageSize]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/expenses", {
        method: "POST",
        body: {
          category,
          amountMinor: Math.round(Number(amountMajor) * 100),
          expenseDate: expenseDate || null,
          supplier: supplier.trim(),
          reference: reference.trim() || null,
        },
      });
      setSupplier("");
      setReference("");
      setFeedback("Expense recorded.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record expense.");
    }
  };

  const handleVoid = async () => {
    if (!voidTarget) return;
    if (!voidReason.trim()) {
      setVoidError("Please enter a reversal reason before voiding.");
      return;
    }
    setError(null);
    setVoidError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/expenses/${voidTarget.id}/void`, {
        method: "POST",
        body: { reason: voidReason.trim() },
      });
      setVoidTarget(null);
      setVoidReason("");
      setFeedback("Negative reversal entry recorded.");
      await load();
    } catch (err) {
      setVoidError(err instanceof ApiProblemError ? err.message : "Failed to void expense.");
    }
  };

  const reversedIds = useMemo(
    () => new Set(items.map((x) => x.reversesExpenseId).filter(Boolean)),
    [items],
  );
  const filteredItems = useMemo(() => {
    return items.filter((e) => {
      if (entryFilter === "active") return e.reversesExpenseId === null && !reversedIds.has(e.id);
      if (entryFilter === "reversals") return e.reversesExpenseId !== null || reversedIds.has(e.id);
      return true;
    });
  }, [entryFilter, items, reversedIds]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Expenses" subtitle="Append-only expense ledger" />
        <Card>
          <CardTitle>Expenses (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Append-only expense tracking and reversals run in server mode.</p>
        </Card>
      </div>
    );
  }

  const currency = items[0]?.currency ?? "INR";
  const showDate = !expView.hiddenColumns.includes("date");
  const showAmount = !expView.hiddenColumns.includes("amount");
  const showAction = !expView.hiddenColumns.includes("action");
  const cellPad = expView.density === "compact" ? "py-1.5" : "py-2.5";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        subtitle={`Append-only expense ledger · Net total: ${formatMoneyMinor(netTotalMinor, currency)}`}
        actions={
          <ViewCustomizer
            sectionKey="expenses"
            title="Expenses"
            columns={[
              { id: "date", label: "Date" },
              { id: "amount", label: "Amount" },
              { id: "action", label: "Action" },
            ]}
            filterOptions={[
              { value: "all", label: "All entries" },
              { value: "active", label: "Active only" },
              { value: "reversals", label: "Reversals only" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Record expense</CardTitle>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label htmlFor="exp-cat" className="mb-1 block text-xs font-medium">
                Category
              </label>
              <select
                id="exp-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                <option value="Utilities">Utilities</option>
                <option value="Rent">Rent</option>
                <option value="Equipment">Equipment</option>
                <option value="Supplies">Supplies</option>
                <option value="Staff">Staff</option>
              </select>
            </div>
            <div>
              <label htmlFor="exp-amt" className="mb-1 block text-xs font-medium">
                Amount ({currency})
              </label>
              <input
                id="exp-amt"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="exp-date" className="mb-1 block text-xs font-medium">
                Date
              </label>
              <input
                id="exp-date"
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="exp-sup" className="mb-1 block text-xs font-medium">
                Supplier (required)
              </label>
              <input
                id="exp-sup"
                required
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="exp-ref" className="mb-1 block text-xs font-medium">
                Reference
              </label>
              <input
                id="exp-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" className="w-full">
              Record expense
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Expense Entries</CardTitle>
            <input
              type="text"
              aria-label="Search expenses"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search supplier, category, ref…"
              className="min-h-10 w-52 rounded-lg border border-[var(--color-border)] px-3 text-xs"
            />
          </div>
          {filteredItems.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">
              {items.length === 0 ? "No expenses recorded." : "No expenses match the selected filter."}
            </p>
          ) : (
            <div tabIndex={0} role="region" aria-label="Expense entries table" className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                    {showDate ? <th className="py-2 pr-3">Date</th> : null}
                    <th className="py-2 pr-3">Category / Supplier</th>
                    {showAmount ? <th className="py-2 pr-3">Amount</th> : null}
                    {showAction ? <th className="py-2">Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((e) => {
                    const isRev = e.reversesExpenseId !== null;
                    const alreadyReversed = reversedIds.has(e.id);
                    return (
                      <tr key={e.id} className="border-b border-[var(--color-border)]">
                        {showDate ? (
                          <td className={`${cellPad} pr-3 font-mono text-xs whitespace-nowrap`}>{e.expenseDate}</td>
                        ) : null}
                        <td className={`${cellPad} pr-3`}>
                          <p className="font-medium">{e.category} · {e.supplier}</p>
                          <p className="text-xs text-[var(--color-text-secondary)]">
                            {isRev ? `Reversal: ${e.reversalReason}` : e.reference ?? "No ref"}
                          </p>
                        </td>
                        {showAmount ? (
                          <td className={`tabular-nums ${cellPad} pr-3 font-semibold`}>
                            {formatMoneyMinor(e.amountMinor, e.currency)}
                          </td>
                        ) : null}
                        {showAction ? (
                          <td className={cellPad}>
                            {isRev ? (
                              <StatusBadge tone="danger" label="Reversal" />
                            ) : alreadyReversed ? (
                              <StatusBadge tone="neutral" label="Reversed" />
                            ) : (
                              <Button type="button" variant="danger" onClick={() => setVoidTarget(e)}>
                                Void
                              </Button>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {nextCursor ? (
            <div className="mt-3 flex justify-center border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                Load more expenses
              </Button>
            </div>
          ) : null}
        </Card>
      </div>

      <ConfirmDialog
        open={voidTarget !== null}
        onOpenChange={(o) => {
          if (!o) {
            setVoidTarget(null);
            setVoidReason("");
            setVoidError(null);
          }
        }}
        title="Void expense entry"
        description="Expenses are append-only. Voiding inserts a matching negative reversal entry."
        consequence={
          voidTarget
            ? `Reversal amount: -${formatMoneyMinor(voidTarget.amountMinor, voidTarget.currency)} (${voidTarget.supplier})`
            : ""
        }
        confirmLabel={
          voidTarget ? `Void ${formatMoneyMinor(voidTarget.amountMinor, voidTarget.currency)}` : "Void expense"
        }
        onConfirm={() => void handleVoid()}
      >
        <label htmlFor="void-exp-reason" className="mb-1 block text-xs font-medium">
          Reversal reason (required)
        </label>
        <input
          id="void-exp-reason"
          required
          value={voidReason}
          onChange={(e) => {
            setVoidReason(e.target.value);
            if (voidError) setVoidError(null);
          }}
          className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
        />
        {voidError ? (
          <p role="alert" className="mt-2 text-xs font-medium text-[var(--color-danger-text)]">
            {voidError}
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
