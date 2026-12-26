"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import {
  createInventoryItem,
  listInventory,
  recordInventoryMovement,
  type InventoryItem as InventoryRow,
} from "../api/inventory";
import { RequiredMark } from "@/shared/ui/required-mark";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";

export default function InventoryScreen() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const invView = prefs.views.inventory;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const stockFilter = filterOverride ?? invView.defaultFilter;
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Gear");
  const [unit, setUnit] = useState("pcs");
  const [threshold, setThreshold] = useState(5);
  const [supplier, setSupplier] = useState("");
  const [unitCostMajor, setUnitCostMajor] = useState("250");

  const [selectedId, setSelectedId] = useState<string>("");
  const [delta, setDelta] = useState(5);
  const [reason, setReason] = useState("received");
  const [note, setNote] = useState("");
  const [costMajor, setCostMajor] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const data = await listInventory(apiFetch, { limit: invView.pageSize, q: debouncedSearch });
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      if (data.items[0] && !selectedId) setSelectedId(data.items[0].id);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
    }
  }, [apiFetch, authenticated, debouncedSearch, demo, invView.pageSize, selectedId]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const data = await listInventory(apiFetch, { limit: invView.pageSize, q: debouncedSearch, cursor: nextCursor });
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more inventory.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listInventory(apiFetch, { limit: invView.pageSize, q: debouncedSearch })
      .then((data) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        if (data.items[0]) setSelectedId((prev) => prev || data.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, invView.pageSize]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await createInventoryItem(apiFetch, {
        name: name.trim(),
        category: category.trim(),
        unit: unit.trim(),
        reorderThreshold: threshold,
        supplier: supplier.trim(),
        unitCostMinor: majorToMinor(unitCostMajor),
      });
      setName("");
      setSupplier("");
      setFeedback("Inventory item created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create item.");
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setError(null);
    setFeedback(null);
    const costMinor = delta > 0 && costMajor.trim() ? majorToMinor(costMajor) : 0;
    if (!Number.isFinite(costMinor) || costMinor < 0) {
      setError("Enter the total cost as an amount.");
      return;
    }
    try {
      const data = await recordInventoryMovement(apiFetch, selectedId, {
        delta,
        reason,
        note: note.trim() || null,
        ...(costMinor > 0 ? { cost: { amountMinor: costMinor, reference: billNumber.trim() || null } } : {}),
      });
      setNote("");
      setCostMajor("");
      setBillNumber("");
      setFeedback(
        `Stock movement recorded (on hand: ${data.onHand}, status: ${data.status}).${data.expenseId ? " Its cost is in Expenses." : ""}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record stock movement.");
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter((i) => {
      if (stockFilter === "low") return i.status === "low" || i.status === "out";
      if (stockFilter === "out") return i.status === "out";
      return true;
    });
  }, [items, stockFilter]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Inventory" subtitle="Track stock in and out; balances can never go below zero" />
        <Card>
          <CardTitle>Inventory (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Row-locked stock movements run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const canManage = user?.role === "owner" || user?.role === "manager";
  const showOnHand = !invView.hiddenColumns.includes("onHand");
  const showReorderAt = !invView.hiddenColumns.includes("reorderAt");
  const showUnitCost = !invView.hiddenColumns.includes("unitCost");
  const showStatus = !invView.hiddenColumns.includes("status");
  const cellPad = invView.density === "compact" ? "py-1.5" : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        subtitle="Track stock in and out; balances can never go below zero"
        actions={
          <ViewCustomizer
            sectionKey="inventory"
            title="Inventory"
            columns={[
              { id: "onHand", label: "On Hand" },
              { id: "reorderAt", label: "Reorder At" },
              { id: "unitCost", label: "Unit Cost" },
              { id: "status", label: "Status" },
            ]}
            filterOptions={[
              { value: "all", label: "All stock" },
              { value: "low", label: "Low & Out only" },
              { value: "out", label: "Out of stock" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      />

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {canManage ? (
        <div className="grid gap-6 @3xl:grid-cols-2">
          <Card>
            <CardTitle className="mb-3">Add inventory item</CardTitle>
            <form onSubmit={handleCreateItem} className="grid gap-3 @xl:grid-cols-2">
              <div className="@xl:col-span-2">
                <label htmlFor="inv-name" className="mb-1 block text-xs font-medium">
                  Item name
                  <RequiredMark />
                </label>
                <input
                  id="inv-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="inv-cat" className="mb-1 block text-xs font-medium">
                  Category
                </label>
                <input
                  id="inv-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="inv-unit" className="mb-1 block text-xs font-medium">
                  Unit
                </label>
                <input id="inv-unit" value={unit} onChange={(e) => setUnit(e.target.value)} className="field w-full" />
              </div>
              <div>
                <label htmlFor="inv-thr" className="mb-1 block text-xs font-medium">
                  Reorder threshold
                </label>
                <WholeNumberInput
                  id="inv-thr"
                  value={String(threshold)}
                  onValueChange={(text) => setThreshold(Number(text))}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="inv-cost" className="mb-1 block text-xs font-medium">
                  Unit cost
                </label>
                <input
                  id="inv-cost"
                  type="number"
                  min="0"
                  step={minorUnitStep()}
                  value={unitCostMajor}
                  onChange={(e) => setUnitCostMajor(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div className="@xl:col-span-2">
                <label htmlFor="inv-sup" className="mb-1 block text-xs font-medium">
                  Supplier
                </label>
                <input
                  id="inv-sup"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div className="@xl:col-span-2">
                <Button type="submit">Create item</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardTitle className="mb-3">Record stock movement</CardTitle>
            <form onSubmit={handleMovement} className="space-y-3">
              <div>
                <label htmlFor="mov-item" className="mb-1 block text-xs font-medium">
                  Item
                </label>
                <select
                  id="mov-item"
                  value={selectedId}
                  onChange={(e) => setSelectedId(e.target.value)}
                  className="field w-full"
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.onHand} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 @xl:grid-cols-2">
                <div>
                  <label htmlFor="mov-delta" className="mb-1 block text-xs font-medium">
                    Delta (+ receive / - issue)
                  </label>
                  <input
                    id="mov-delta"
                    type="number"
                    required
                    value={delta}
                    onChange={(e) => setDelta(Number(e.target.value))}
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="mov-reason" className="mb-1 block text-xs font-medium">
                    Reason
                  </label>
                  <select
                    id="mov-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="field w-full"
                  >
                    <option value="received">Received</option>
                    <option value="issued">Issued</option>
                    <option value="damaged">Damaged</option>
                    <option value="count_adjustment">Count adjustment</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mov-note" className="mb-1 block text-xs font-medium">
                  Note
                </label>
                <input id="mov-note" value={note} onChange={(e) => setNote(e.target.value)} className="field w-full" />
              </div>
              {delta > 0 ? (
                <div className="grid gap-3 @xl:grid-cols-2">
                  <div>
                    <label htmlFor="mov-cost" className="mb-1 block text-xs font-medium">
                      Total cost (optional, saved as an expense)
                    </label>
                    <input
                      id="mov-cost"
                      type="number"
                      min="0"
                      step={minorUnitStep()}
                      value={costMajor}
                      onChange={(e) => setCostMajor(e.target.value)}
                      className="field w-full"
                    />
                  </div>
                  <div>
                    <label htmlFor="mov-bill" className="mb-1 block text-xs font-medium">
                      Supplier bill number
                    </label>
                    <input
                      id="mov-bill"
                      maxLength={128}
                      value={billNumber}
                      onChange={(e) => setBillNumber(e.target.value)}
                      className="field w-full"
                    />
                  </div>
                </div>
              ) : null}
              <Button type="submit" disabled={!selectedId}>
                Record movement
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Stock items</CardTitle>
          <input
            type="text"
            aria-label="Search stock items"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search item, category, supplier…"
            className="field field-sm w-56"
          />
        </div>
        {filteredItems.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No inventory items match the selected view.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Inventory stock items table" className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  {showOnHand ? <th className="text-right">On hand</th> : null}
                  {showReorderAt ? <th className="text-right">Reorder at</th> : null}
                  {showUnitCost ? <th className="text-right">Unit cost</th> : null}
                  {showStatus ? <th className="pl-6">Status</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((i) => (
                  <tr key={i.id}>
                    <td className={cellPad}>
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">{formatStatus(i.category)}</p>
                    </td>
                    {showOnHand ? (
                      <td className={`tabular-nums ${cellPad} text-right font-semibold`}>
                        {i.onHand} {i.unit}
                      </td>
                    ) : null}
                    {showReorderAt ? (
                      <td className={`tabular-nums ${cellPad} text-right`}>{i.reorderThreshold}</td>
                    ) : null}
                    {showUnitCost ? (
                      <td className={`tabular-nums ${cellPad} text-right`}>
                        {formatMoneyMinor(i.unitCostMinor, i.currency)}
                      </td>
                    ) : null}
                    {showStatus ? (
                      <td className={`${cellPad} pl-6`}>
                        <StatusBadge
                          tone={i.status === "ok" ? "active" : i.status === "low" ? "warning" : "danger"}
                          label={i.status === "ok" ? "OK" : formatStatus(i.status)}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextCursor ? (
          <div className="mt-3 flex justify-center border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
              Load more items
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
