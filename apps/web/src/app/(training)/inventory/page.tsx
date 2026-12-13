"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";

interface InventoryRow {
  id: string;
  name: string;
  category: string;
  unit: string;
  reorderThreshold: number;
  supplier: string;
  unitCostMinor: number;
  currency: string;
  onHand: number;
  status: "ok" | "low" | "out";
}

export default function InventoryPage() {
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
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(invView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(
        `/api/v1/inventory?${qs.toString()}`,
      );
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
      const qs = new URLSearchParams({ limit: String(invView.pageSize), cursor: nextCursor });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(
        `/api/v1/inventory?${qs.toString()}`,
      );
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
    const qs = new URLSearchParams({ limit: String(invView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(`/api/v1/inventory?${qs.toString()}`)
      .then(({ data }) => {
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
      await apiFetch("/api/v1/inventory", {
        method: "POST",
        body: {
          name: name.trim(),
          category: category.trim(),
          unit: unit.trim(),
          reorderThreshold: threshold,
          supplier: supplier.trim(),
          unitCostMinor: Math.round(Number(unitCostMajor) * 100),
        },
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
    try {
      const { data } = await apiFetch<{ onHand: number; status: string }>(`/api/v1/inventory/${selectedId}/movements`, {
        method: "POST",
        body: { delta, reason, note: note.trim() || null },
      });
      setNote("");
      setFeedback(`Stock movement recorded (on hand: ${data.onHand}, status: ${data.status}).`);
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
        <PageHeader title="Inventory" subtitle="Append-only stock movements with row-locked non-negative balance" />
        <Card>
          <CardTitle>Inventory (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Row-locked stock movements run in server mode.</p>
        </Card>
      </div>
    );
  }

  const canManage = user?.role === "owner" || user?.role === "manager";
  const showOnHand = !invView.hiddenColumns.includes("onHand");
  const showReorderAt = !invView.hiddenColumns.includes("reorderAt");
  const showUnitCost = !invView.hiddenColumns.includes("unitCost");
  const showStatus = !invView.hiddenColumns.includes("status");
  const cellPad = invView.density === "compact" ? "py-1.5" : "py-2.5";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        subtitle="Append-only stock movements with row-locked non-negative balance"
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
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      {canManage ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle className="mb-3">Add inventory item</CardTitle>
            <form onSubmit={handleCreateItem} className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="inv-name" className="mb-1 block text-xs font-medium">
                  Item name (required)
                </label>
                <input
                  id="inv-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-unit" className="mb-1 block text-xs font-medium">
                  Unit
                </label>
                <input
                  id="inv-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-thr" className="mb-1 block text-xs font-medium">
                  Reorder threshold
                </label>
                <input
                  id="inv-thr"
                  type="number"
                  min={0}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
                  step="0.01"
                  value={unitCostMajor}
                  onChange={(e) => setUnitCostMajor(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="inv-sup" className="mb-1 block text-xs font-medium">
                  Supplier
                </label>
                <input
                  id="inv-sup"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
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
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.onHand} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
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
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
                <input
                  id="mov-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <Button type="submit" disabled={!selectedId}>
                Record movement
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Stock Items</CardTitle>
          <input
            type="text"
            aria-label="Search stock items"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search item, category, supplier…"
            className="min-h-10 w-56 rounded-lg border border-[var(--color-border)] px-3 text-xs"
          />
        </div>
        {filteredItems.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No inventory items match the selected view.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Inventory stock items table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">Item</th>
                  {showOnHand ? <th className="py-2 pr-3">On Hand</th> : null}
                  {showReorderAt ? <th className="py-2 pr-3">Reorder At</th> : null}
                  {showUnitCost ? <th className="py-2 pr-3">Unit Cost</th> : null}
                  {showStatus ? <th className="py-2">Status</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((i) => (
                  <tr key={i.id} className="border-b border-[var(--color-border)]">
                    <td className={`${cellPad} pr-3`}>
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">{i.category}</p>
                    </td>
                    {showOnHand ? (
                      <td className={`tabular-nums ${cellPad} pr-3 font-semibold`}>
                        {i.onHand} {i.unit}
                      </td>
                    ) : null}
                    {showReorderAt ? <td className={`tabular-nums ${cellPad} pr-3`}>{i.reorderThreshold}</td> : null}
                    {showUnitCost ? (
                      <td className={`tabular-nums ${cellPad} pr-3`}>{formatMoneyMinor(i.unitCostMinor, i.currency)}</td>
                    ) : null}
                    {showStatus ? (
                      <td className={cellPad}>
                        <StatusBadge
                          tone={i.status === "ok" ? "active" : i.status === "low" ? "warning" : "danger"}
                          label={i.status.toUpperCase()}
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

