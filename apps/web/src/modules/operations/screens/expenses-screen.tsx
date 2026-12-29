"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { waitingText } from "@/shared/api/approvals";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { formatMoneyMinor, formatDate, formatStatus } from "@/shared/lib/format";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { createExpense, listExpenses, voidExpense, type Expense } from "../api/expenses";
import { RequiredMark } from "@/shared/ui/required-mark";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { Plus, Receipt } from "lucide-react";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter } from "@/shared/ui/list-footer";
import { FilterBar, SearchField, FilterSelect } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";
import { SkeletonRows } from "@/shared/ui/skeleton";

function ExpensesView() {
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const expView = prefs.views.expenses;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const entryFilter = filterOverride ?? expView.defaultFilter;
  const [items, setItems] = useState<Expense[]>([]);
  /** The first answer is in; until then nothing may be called empty. */
  const [loaded, setLoaded] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [netTotalMinor, setNetTotalMinor] = useState(0);
  const [category, setCategory] = useState("Utilities");
  const [amountMajor, setAmountMajor] = useState("500");
  const branchToday = useBranchToday();
  const [expenseDate, setExpenseDate] = useState(branchToday);
  const [supplier, setSupplier] = useState("");
  const [reference, setReference] = useState("");
  const [voidTarget, setVoidTarget] = useState<Expense | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (!authenticated) return;
    try {
      const data = await listExpenses(apiFetch, { limit: expView.pageSize, q: debouncedSearch });
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setNetTotalMinor(data.netTotalMinor);
      setLoaded(true);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
    }
  }, [apiFetch, authenticated, debouncedSearch, expView.pageSize]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const data = await listExpenses(apiFetch, { limit: expView.pageSize, q: debouncedSearch, cursor: nextCursor });
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more expenses.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void listExpenses(apiFetch, { limit: expView.pageSize, q: debouncedSearch })
      .then((data) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        setNetTotalMinor(data.netTotalMinor);
        setLoaded(true);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, expView.pageSize]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const waits = await createExpense(apiFetch, {
        category,
        amountMinor: majorToMinor(amountMajor),
        expenseDate: expenseDate || null,
        supplier: supplier.trim(),
        reference: reference.trim() || null,
      });
      setSupplier("");
      setReference("");
      setAdding(false);
      setFeedback(waits ? waitingText(waits) : "Expense recorded.");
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
      await voidExpense(apiFetch, voidTarget.id, voidReason.trim());
      setVoidTarget(null);
      setVoidReason("");
      setFeedback("Negative reversal entry recorded.");
      await load();
    } catch (err) {
      setVoidError(err instanceof ApiProblemError ? err.message : "Failed to void expense.");
    }
  };

  const reversedIds = useMemo(() => new Set(items.map((x) => x.reversesExpenseId).filter(Boolean)), [items]);
  const filteredItems = useMemo(() => {
    return items.filter((e) => {
      if (entryFilter === "active") return e.reversesExpenseId === null && !reversedIds.has(e.id);
      if (entryFilter === "reversals") return e.reversesExpenseId !== null || reversedIds.has(e.id);
      return true;
    });
  }, [entryFilter, items, reversedIds]);

  const currency = items[0]?.currency ?? "INR";
  const showDate = !expView.hiddenColumns.includes("date");
  const showAmount = !expView.hiddenColumns.includes("amount");
  const showAction = !expView.hiddenColumns.includes("action");
  const cellPad = expView.density === "compact" ? "py-1.5" : "";

  const openForm = () => {
    setError(null);
    setAdding(true);
  };

  const clearFilters = () => {
    setSearchQuery("");
    setFilterOverride("all");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        subtitle={`Record and review gym expenses${loaded ? ` · Net total: ${formatMoneyMinor(netTotalMinor, currency)}` : ""}`}
        actions={
          <>
            <Button type="button" onClick={openForm}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Record expense
            </Button>
          </>
        }
      />

      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <Card className="space-y-4">
        <CardTitle className="sr-only">Expense entries</CardTitle>
        <FilterBar
          active={Boolean(searchQuery) || entryFilter !== "all"}
          onClear={clearFilters}
          view={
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
        >
          <SearchField
            label="Search expenses"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search supplier, category, ref…"
          />
          <FilterSelect label="Entries" value={entryFilter} neutral="all" onChange={setFilterOverride}>
            <option value="all">All entries</option>
            <option value="active">Active only</option>
            <option value="reversals">Reversals only</option>
          </FilterSelect>
        </FilterBar>
        {!loaded ? (
          error ? null : (
            <SkeletonRows label="expenses" />
          )
        ) : filteredItems.length === 0 ? (
          <NoMatches
            what="expenses"
            active={Boolean(searchQuery) || entryFilter !== "all"}
            onClear={clearFilters}
            more={Boolean(nextCursor)}
            icon={Receipt}
          />
        ) : (
          <TableRegion label="Expense entries table">
            <table className="data-table">
              <thead>
                <tr>
                  {showDate ? <th>Date</th> : null}
                  <th>Supplier</th>
                  <th className="cell-wide">Category</th>
                  <th className="cell-wide">Reference</th>
                  {showAmount ? <th className="text-right">Amount</th> : null}
                  {showAction ? <th className="text-right">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((e) => {
                  const isRev = e.reversesExpenseId !== null;
                  const alreadyReversed = reversedIds.has(e.id);
                  return (
                    <tr key={e.id} className="stack-row">
                      {showDate ? (
                        <td className={`cell-detail ${cellPad} tabular-nums whitespace-nowrap`}>
                          {formatDate(e.expenseDate)}
                        </td>
                      ) : null}
                      <td className={`cell-lead ${cellPad}`}>
                        <p className="font-medium">{e.supplier}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {isRev ? (
                            `Reversal: ${e.reversalReason}`
                          ) : (
                            <span className="cell-narrow">
                              {[formatStatus(e.category), e.reference].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </p>
                      </td>
                      <td className={`cell-wide ${cellPad}`}>{formatStatus(e.category)}</td>
                      <td className={`cell-wide ${cellPad} text-[var(--color-text-secondary)]`}>
                        {e.reference || "—"}
                      </td>
                      {showAmount ? (
                        <td className={`cell-figure tabular-nums ${cellPad} text-right font-semibold`}>
                          {formatMoneyMinor(e.amountMinor, e.currency)}
                        </td>
                      ) : null}
                      {showAction ? (
                        <td className={`cell-state ${cellPad} text-right`}>
                          {isRev ? (
                            <StatusBadge tone="danger" label="Reversal" />
                          ) : alreadyReversed ? (
                            <StatusBadge tone="neutral" label="Reversed" />
                          ) : (
                            <Button type="button" size="sm" variant="ghost" onClick={() => setVoidTarget(e)}>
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
          </TableRegion>
        )}
        {loaded ? (
          <ListFooter
            shown={filteredItems.length}
            hasMore={Boolean(nextCursor)}
            loading={loadingMore}
            onMore={() => void loadMore()}
            label="Load more expenses"
          />
        ) : null}{" "}
      </Card>

      <FormSheet
        open={adding}
        onOpenChange={setAdding}
        title="Record expense"
        description="Expenses can't be edited later, only voided."
        error={error}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="exp-cat" className="mb-1 block text-xs font-medium">
              Category
            </label>
            <select
              id="exp-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="field w-full"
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
              min={minorUnitStep(currency)}
              step={minorUnitStep(currency)}
              required
              value={amountMajor}
              onChange={(e) => setAmountMajor(e.target.value)}
              className="field w-full"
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
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="exp-sup" className="mb-1 block text-xs font-medium">
              Supplier
              <RequiredMark />
            </label>
            <input
              id="exp-sup"
              required
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="field w-full"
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
              className="field w-full"
            />
          </div>
          <Button type="submit" className="w-full">
            Record expense
          </Button>
        </form>
      </FormSheet>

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
        description="Expenses can't be edited. Voiding one adds a matching reversal entry."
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
          Reversal reason
          <RequiredMark />
        </label>
        <input
          id="void-exp-reason"
          required
          value={voidReason}
          onChange={(e) => {
            setVoidReason(e.target.value);
            if (voidError) setVoidError(null);
          }}
          className="field w-full"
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

export default function ExpensesScreen() {
  return (
    <DemoData>
      <ExpensesView />
    </DemoData>
  );
}
