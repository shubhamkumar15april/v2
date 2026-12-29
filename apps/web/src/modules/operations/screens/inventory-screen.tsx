"use client";

import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import {
  createInventoryItem,
  listInventory,
  recordInventoryMovement,
  type InventoryItem as InventoryRow,
} from "../api/inventory";
import { RequiredMark } from "@/shared/ui/required-mark";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { ArrowLeftRight, Package, Plus } from "lucide-react";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter } from "@/shared/ui/list-footer";
import { FilterBar, SearchField, FilterSelect } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";
import { SkeletonRows } from "@/shared/ui/skeleton";

function InventoryView() {
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const invView = prefs.views.inventory;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const stockFilter = filterOverride ?? invView.defaultFilter;
  const [items, setItems] = useState<InventoryRow[]>([]);
  /** The first answer is in; until then nothing may be called empty. */
  const [loaded, setLoaded] = useState(false);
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
  const [form, setForm] = useState<"item" | "movement" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (!authenticated) return;
    try {
      const data = await listInventory(apiFetch, { limit: invView.pageSize, q: debouncedSearch });
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setLoaded(true);
      if (data.items[0] && !selectedId) setSelectedId(data.items[0].id);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
    }
  }, [apiFetch, authenticated, debouncedSearch, invView.pageSize, selectedId]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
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
    if (!authenticated) return;
    let active = true;
    void listInventory(apiFetch, { limit: invView.pageSize, q: debouncedSearch })
      .then((data) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        setLoaded(true);
        if (data.items[0]) setSelectedId((prev) => prev || data.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, invView.pageSize]);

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
      setForm(null);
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
      setForm(null);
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

  const canManage = useCan()("inventory.manage");
  const showOnHand = !invView.hiddenColumns.includes("onHand");
  const showReorderAt = !invView.hiddenColumns.includes("reorderAt");
  const showUnitCost = !invView.hiddenColumns.includes("unitCost");
  const showStatus = !invView.hiddenColumns.includes("status");
  const cellPad = invView.density === "compact" ? "py-1.5" : "";

  const openForm = (next: "item" | "movement") => {
    setError(null);
    setForm(next);
  };

  const clearFilters = () => {
    setSearchQuery("");
    setFilterOverride("all");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        subtitle="Track stock in and out; balances can never go below zero"
        actions={
          <>
            {canManage ? (
              <>
                <Button type="button" variant="secondary" onClick={() => openForm("movement")}>
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  Stock movement
                </Button>
                <Button type="button" onClick={() => openForm("item")}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add item
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{form ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <Card className="space-y-4">
        <CardTitle className="sr-only">Stock items</CardTitle>
        <FilterBar
          active={Boolean(searchQuery) || stockFilter !== "all"}
          onClear={clearFilters}
          view={
            <ViewCustomizer
              sectionKey="inventory"
              title="Inventory"
              columns={[
                { id: "onHand", label: "On hand" },
                { id: "reorderAt", label: "Reorder at" },
                { id: "unitCost", label: "Unit cost" },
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
        >
          <SearchField
            label="Search stock items"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search item, category, supplier…"
          />
          <FilterSelect label="Stock" value={stockFilter} neutral="all" onChange={setFilterOverride}>
            <option value="all">All stock</option>
            <option value="low">Low &amp; out</option>
            <option value="out">Out of stock</option>
          </FilterSelect>
        </FilterBar>
        {!loaded ? (
          error ? null : (
            <SkeletonRows label="stock items" />
          )
        ) : filteredItems.length === 0 ? (
          <NoMatches
            what="stock items"
            active={Boolean(searchQuery) || stockFilter !== "all"}
            onClear={clearFilters}
            more={Boolean(nextCursor)}
            icon={Package}
          />
        ) : (
          <TableRegion label="Inventory stock items table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="cell-wide">Supplier</th>
                  {showOnHand ? <th className="text-right">On hand</th> : null}
                  {showReorderAt ? <th className="text-right">Reorder at</th> : null}
                  {showUnitCost ? <th className="text-right">Unit cost</th> : null}
                  {showStatus ? <th className="pl-6">Status</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((i) => (
                  <tr key={i.id} className="stack-row">
                    <td className={`cell-lead ${cellPad}`}>
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">{formatStatus(i.category)}</p>
                    </td>
                    <td className={`cell-wide ${cellPad} text-[var(--color-text-secondary)]`}>{i.supplier || "—"}</td>
                    {showOnHand ? (
                      <td className={`cell-figure tabular-nums ${cellPad} text-right font-semibold`}>
                        {i.onHand} {i.unit}
                      </td>
                    ) : null}
                    {showReorderAt ? (
                      <td data-label="Reorder at" className={`cell-detail tabular-nums ${cellPad} @xl:text-right`}>
                        {i.reorderThreshold}
                      </td>
                    ) : null}
                    {showUnitCost ? (
                      <td data-label="Unit cost" className={`cell-note tabular-nums ${cellPad} @xl:text-right`}>
                        {formatMoneyMinor(i.unitCostMinor, i.currency)}
                      </td>
                    ) : null}
                    {showStatus ? (
                      <td className={`cell-state ${cellPad} pl-6`}>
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
          </TableRegion>
        )}
        {loaded ? (
          <ListFooter
            shown={filteredItems.length}
            hasMore={Boolean(nextCursor)}
            loading={loadingMore}
            onMore={() => void loadMore()}
            label="Load more items"
          />
        ) : null}{" "}
      </Card>

      <FormSheet
        open={form === "item"}
        onOpenChange={(open) => setForm(open ? "item" : null)}
        title="Add item"
        error={error}
      >
        <form onSubmit={handleCreateItem} className="grid gap-3 @sm:grid-cols-2">
          <div className="@sm:col-span-2">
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
          <div className="@sm:col-span-2">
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
          <div className="@sm:col-span-2">
            <Button type="submit" className="w-full">
              Add item
            </Button>
          </div>
        </form>
      </FormSheet>
      <FormSheet
        open={form === "movement"}
        onOpenChange={(open) => setForm(open ? "movement" : null)}
        title="Stock movement"
        description="Stock received, issued, damaged or counted."
        error={error}
      >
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
          <div className="grid gap-3 @sm:grid-cols-2">
            <div>
              <label htmlFor="mov-delta" className="mb-1 block text-xs font-medium">
                Change (+ received, - issued)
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
            <div className="grid gap-3 @sm:grid-cols-2">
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
          <Button type="submit" className="w-full" disabled={!selectedId}>
            Record movement
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function InventoryScreen() {
  return (
    <DemoData>
      <InventoryView />
    </DemoData>
  );
}
