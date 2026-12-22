"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Button, Card, CardTitle, Notice, StatusBadge, fieldClass } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { formatDateTime, formatMoneyMinor } from "@/shared/lib/format";
import { MemberCombobox } from "@/modules/members";
import {
  closeCashDesk,
  createSale,
  getCashDesk,
  getSaleCatalog,
  openCashDesk,
  setSalePrice,
  type CashDesk,
  type SaleCatalogItem,
} from "../api/counter";

const toMinor = (major: string) => Math.round(Number(major) * 100);

/** WF-50 product sales and WF-57/58 cash desk opening and closing. */
export default function CounterScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
  const [desk, setDesk] = useState<CashDesk | null>(null);
  const [catalog, setCatalog] = useState<SaleCatalogItem[]>([]);
  const [floatMajor, setFloatMajor] = useState("0");
  const [countedMajor, setCountedMajor] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [memberId, setMemberId] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  // The invoice the last sale raised, so the desk can go straight to taking payment.
  const [saleInvoiceId, setSaleInvoiceId] = useState<string | null>(null);

  // Bumped after every write so the effect below reads again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.all([getCashDesk(apiFetch), getSaleCatalog(apiFetch)])
      .then(([nextDesk, items]) => {
        if (!active) return;
        setDesk(nextDesk);
        setCatalog(items);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load the counter.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, reload]);

  const run = async (action: () => Promise<string>) => {
    setError(null);
    setFeedback(null);
    setSaleInvoiceId(null);
    try {
      setFeedback(await action());
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Counter sales" subtitle="Cash desk and product sales" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            The cash desk and product sales run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const current = desk?.current ?? null;
  const currency = current?.currency ?? catalog[0]?.currency ?? "INR";
  const lines = Object.entries(cart)
    .filter(([, quantity]) => quantity > 0)
    .map(([itemId, quantity]) => ({ itemId, quantity }));
  const total = lines.reduce((sum, line) => {
    const item = catalog.find((c) => c.id === line.itemId);
    return sum + (item?.salePriceMinor ?? 0) * line.quantity;
  }, 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Counter sales" subtitle="Cash desk and product sales" />
      <Notice tone="error">{error}</Notice>
      {feedback ? (
        <Notice tone="success">
          {feedback}
          {saleInvoiceId ? (
            <>
              {" "}
              <Link
                href={`/billing/invoices/view?id=${encodeURIComponent(saleInvoiceId)}`}
                className="font-medium underline underline-offset-2"
              >
                Take payment
              </Link>
            </>
          ) : null}
        </Notice>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Cash desk</CardTitle>
          {current ? (
            <div className="space-y-3 text-sm">
              <p>
                <StatusBadge tone="active" label="Open" /> since {formatDateTime(current.openedAt)}
              </p>
              <p>
                Float {formatMoneyMinor(current.openingFloatMinor, currency)} · Cash in{" "}
                {formatMoneyMinor(current.cashInMinor, currency)} · Out{" "}
                {formatMoneyMinor(current.cashOutMinor, currency)}
              </p>
              <p className="font-medium">Expected in drawer: {formatMoneyMinor(current.expectedMinor, currency)}</p>
              <label className="block text-xs font-medium">
                Counted cash ({currency})
                <input
                  className={fieldClass}
                  type="number"
                  min="0"
                  step="0.01"
                  value={countedMajor}
                  onChange={(e) => setCountedMajor(e.target.value)}
                />
              </label>
              <label className="block text-xs font-medium">
                Note (required if the count differs)
                <input
                  className={fieldClass}
                  maxLength={500}
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                />
              </label>
              <Button
                disabled={countedMajor === ""}
                onClick={() =>
                  void run(async () => {
                    const closed = await closeCashDesk(apiFetch, toMinor(countedMajor), closeNote.trim() || null);
                    setCountedMajor("");
                    setCloseNote("");
                    return `Cash desk closed. Variance ${formatMoneyMinor(closed.varianceMinor ?? 0, currency)}.`;
                  })
                }
              >
                Close cash desk
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block text-xs font-medium">
                Opening float ({currency})
                <input
                  className={fieldClass}
                  type="number"
                  min="0"
                  step="0.01"
                  value={floatMajor}
                  onChange={(e) => setFloatMajor(e.target.value)}
                />
              </label>
              <Button
                onClick={() =>
                  void run(async () => {
                    await openCashDesk(apiFetch, toMinor(floatMajor));
                    return "Cash desk opened.";
                  })
                }
              >
                Open cash desk
              </Button>
            </div>
          )}
          {desk?.recent.length ? (
            <ul className="mt-4 space-y-1 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-secondary)]">
              {desk.recent
                .filter((s) => s.status === "closed")
                .map((s) => (
                  <li key={s.id}>
                    {formatDateTime(s.closedAt)} · expected {formatMoneyMinor(s.expectedMinor, s.currency)} · counted{" "}
                    {formatMoneyMinor(s.countedMinor ?? 0, s.currency)} · variance{" "}
                    {formatMoneyMinor(s.varianceMinor ?? 0, s.currency)}
                  </li>
                ))}
            </ul>
          ) : null}
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle className="mb-3">Sell products</CardTitle>
          <div className="space-y-3">
            <MemberCombobox id="sale-member" label="Member" required value={memberId} onChange={setMemberId} />
            {catalog.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No inventory items yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)]">
                {catalog.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>
                      <span className="font-medium">{item.name}</span>{" "}
                      <span className="text-[var(--color-text-secondary)]">
                        {item.salePriceMinor === null
                          ? "not for sale"
                          : formatMoneyMinor(item.salePriceMinor, item.currency)}{" "}
                        · {item.onHand} {item.unit} in stock
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {management ? (
                        <>
                          <input
                            aria-label={`Sale price for ${item.name}`}
                            placeholder="Price"
                            type="number"
                            min="0"
                            step="0.01"
                            className="min-h-11 w-24 rounded-md border border-[var(--color-border)] bg-transparent px-2 text-sm"
                            value={prices[item.id] ?? ""}
                            onChange={(e) => setPrices((p) => ({ ...p, [item.id]: e.target.value }))}
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void run(async () => {
                                const raw = prices[item.id] ?? "";
                                await setSalePrice(apiFetch, item.id, raw === "" ? null : toMinor(raw));
                                return raw === "" ? `${item.name} removed from sale.` : `${item.name} price saved.`;
                              })
                            }
                          >
                            Set price
                          </Button>
                        </>
                      ) : null}
                      {item.salePriceMinor !== null ? (
                        <input
                          aria-label={`Quantity of ${item.name}`}
                          type="number"
                          min="0"
                          max={item.onHand}
                          className="min-h-11 w-20 rounded-md border border-[var(--color-border)] bg-transparent px-2 text-sm"
                          value={cart[item.id] ?? 0}
                          onChange={(e) =>
                            setCart((c) => ({ ...c, [item.id]: Math.max(0, Number(e.target.value) || 0) }))
                          }
                        />
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">Total {formatMoneyMinor(total, currency)}</span>
              <Button
                disabled={!memberId || lines.length === 0}
                onClick={() =>
                  void run(async () => {
                    const sale = await createSale(apiFetch, memberId, lines);
                    setCart({});
                    setSaleInvoiceId(sale.invoice.id);
                    return `Invoice ${sale.invoice.number} raised for ${formatMoneyMinor(sale.invoice.totalMinor, sale.invoice.currency)}.`;
                  })
                }
              >
                Raise invoice
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
