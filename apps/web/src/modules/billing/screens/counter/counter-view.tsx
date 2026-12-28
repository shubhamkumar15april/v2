"use client";

import React, { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Button, Card, CardTitle, Notice, StatusBadge, fieldClass } from "@/shared/ui";
import { ApiProblemError } from "@/shared/auth/session-context";
import type { ApiRead } from "@/shared/api/use-api-read";
import { ReadSection } from "@/shared/ui/read-section";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { formatDateTime, formatMoneyMinor } from "@/shared/lib/format";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { MemberCombobox } from "@/modules/members";
import type { CashDesk, SaleCreated, SaleItem, SaleLine } from "../../api/counter";
import { InvoicePaymentForm } from "../invoice-detail/shared";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";

type Read<T> = Pick<ApiRead<T>, "data" | "loading" | "refreshing" | "error" | "reload">;

/** Where the counter's data comes from. Actions reject with a `CounterRefusal` or an API problem, whose text is shown. */
export interface CounterSource {
  management: boolean;
  desk: Read<CashDesk>;
  catalog: Read<SaleItem[]>;
  openDesk: (floatMinor: number) => Promise<void>;
  /** Resolves to the variance. */
  closeDesk: (countedMinor: number, note: string | null) => Promise<number>;
  setPrice: (item: SaleItem, salePriceMinor: number | null) => Promise<void>;
  sell: (memberId: string, lines: SaleLine[]) => Promise<SaleCreated>;
  pay: (
    sale: SaleCreated,
    input: { amountMinor: number; method: string; externalReference: string | null },
  ) => Promise<void>;
}

/** A refusal from the demo store, with the message to show. */
export class CounterRefusal extends Error {}

const refusalText = (err: unknown, fallback: string) =>
  err instanceof ApiProblemError || err instanceof CounterRefusal ? err.message : fallback;

/** WF-50 product sales and WF-57/58 cash desk opening and closing, over server or demo data. */
export function CounterView({ source }: { source: CounterSource }) {
  const { management, desk: deskRead, catalog: catalogRead } = source;
  const [floatMajor, setFloatMajor] = useState("0");
  const [countedMajor, setCountedMajor] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [memberId, setMemberId] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  // The last sale's invoice and member, so the desk takes payment here without leaving the counter.
  const [sale, setSale] = useState<SaleCreated | null>(null);

  const catalog = catalogRead.data ?? [];
  // Prices are a saved record: they open for change in Edit mode only, so a sale never shows a price box.
  const edit = useEditMode(false, () => setPrices({}));
  const pricing = management && edit.on;
  const profile = useBranchProfile();
  const refresh = () => {
    void deskRead.reload();
    void catalogRead.reload();
  };

  const run = async (action: () => Promise<string>) => {
    setError(null);
    setFeedback(null);
    setSale(null);
    try {
      setFeedback(await action());
    } catch (err) {
      setError(refusalText(err, "The change was not saved."));
    } finally {
      // Also after a refusal: "someone else changed this" needs the latest version before a retry can work.
      refresh();
    }
  };

  const current = deskRead.data?.current ?? null;
  const currency = current?.currency ?? catalog[0]?.currency ?? profile.currency;
  const lines = Object.entries(cart)
    .filter(([, quantity]) => quantity > 0)
    .map(([itemId, quantity]) => ({ itemId, quantity }));
  const total = lines.reduce((sum, line) => {
    const item = catalog.find((c) => c.id === line.itemId);
    return sum + (item?.salePriceMinor ?? 0) * line.quantity;
  }, 0);

  /** One line per product; the prices and the quantities each keep a column of their own. */
  const columns = pricing ? "@3xl:grid-cols-[minmax(0,1fr)_12rem_5rem]" : "@3xl:grid-cols-[minmax(0,1fr)_5rem]";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Counter sales"
        subtitle="Cash desk and product sales"
        actions={management ? <EditModeSwitch mode={edit} /> : undefined}
      />
      <Notice tone="error">{error}</Notice>
      {feedback ? (
        <Notice tone="success">
          {feedback}
          {sale ? (
            <>
              {" "}
              <Link
                href={`/billing/invoices/view?id=${encodeURIComponent(sale.invoice.id)}`}
                className="font-medium underline underline-offset-2"
              >
                Open invoice
              </Link>
            </>
          ) : null}
        </Notice>
      ) : null}
      {sale && sale.invoice.totalMinor > 0 ? (
        <InvoicePaymentForm
          key={sale.invoice.id}
          idPrefix="counter-pay"
          invoiceNumber={sale.invoice.number}
          currency={sale.invoice.currency}
          outstandingMinor={sale.invoice.totalMinor}
          online={{
            invoices: [{ id: sale.invoice.id, number: sale.invoice.number, outstandingMinor: sale.invoice.totalMinor }],
            onPaid: ({ amountMinor }) => {
              setSale(null);
              setFeedback(
                `Payment of ${formatMoneyMinor(amountMinor, sale.invoice.currency)} received online for ${sale.invoice.number}.`,
              );
              refresh();
            },
          }}
          onSubmit={async ({ amountMinor, method, externalReference }) => {
            try {
              await source.pay(sale, { amountMinor, method, externalReference });
            } catch (err) {
              return refusalText(err, "Payment failed.");
            }
            setSale(null);
            setFeedback(
              `Payment of ${formatMoneyMinor(amountMinor, sale.invoice.currency)} recorded for ${sale.invoice.number}.`,
            );
            refresh();
            return null;
          }}
        />
      ) : null}
      <div className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <Card>
          <CardTitle className="mb-3">Sell products</CardTitle>
          <div className="space-y-3">
            <MemberCombobox id="sale-member" label="Member" required value={memberId} onChange={setMemberId} />
            <ReadSection read={catalogRead} label="products">
              {() =>
                catalog.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-secondary)]">No inventory items yet.</p>
                ) : (
                  <>
                    <div
                      aria-hidden="true"
                      className={cn(
                        "hidden gap-3 border-b border-[var(--color-border)] pb-2 text-xs font-medium text-[var(--color-text-secondary)] @3xl:grid",
                        columns,
                      )}
                    >
                      <span>Product</span>
                      {pricing ? <span>New price</span> : null}
                      <span>Quantity</span>
                    </div>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {catalog.map((item) => (
                        <li
                          key={item.id}
                          className={cn(
                            "flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm @3xl:grid @3xl:gap-3",
                            columns,
                          )}
                        >
                          <span className="min-w-0 max-sm:w-full">
                            <span className="block font-medium">{item.name}</span>
                            <span className="block text-xs text-[var(--color-text-secondary)]">
                              {item.salePriceMinor === null
                                ? "not for sale"
                                : formatMoneyMinor(item.salePriceMinor, item.currency)}{" "}
                              · {item.onHand} {item.unit} in stock
                            </span>
                          </span>
                          {pricing ? (
                            <span className="flex items-center gap-2">
                              <input
                                aria-label={`Sale price for ${item.name}`}
                                placeholder="Price"
                                type="number"
                                min="0"
                                step={minorUnitStep(currency)}
                                className="field w-24 bg-transparent"
                                value={prices[item.id] ?? ""}
                                onChange={(e) => {
                                  edit.markDirty();
                                  setPrices((p) => ({ ...p, [item.id]: e.target.value }));
                                }}
                              />
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  void run(async () => {
                                    const raw = prices[item.id] ?? "";
                                    await source.setPrice(item, raw === "" ? null : majorToMinor(raw, currency));
                                    edit.saved();
                                    return raw === "" ? `${item.name} removed from sale.` : `${item.name} price saved.`;
                                  })
                                }
                              >
                                Set price
                              </Button>
                            </span>
                          ) : null}
                          {item.salePriceMinor !== null ? (
                            <WholeNumberInput
                              aria-label={`Quantity of ${item.name}`}
                              className="field w-20 bg-transparent"
                              value={String(cart[item.id] ?? 0)}
                              onValueChange={(text) =>
                                setCart((c) => ({ ...c, [item.id]: Math.min(item.onHand, Number(text)) }))
                              }
                            />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </>
                )
              }
            </ReadSection>
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">Total {formatMoneyMinor(total, currency)}</span>
              <Button
                disabled={!memberId || lines.length === 0}
                onClick={() =>
                  void run(async () => {
                    const created = await source.sell(memberId, lines);
                    setCart({});
                    setSale(created);
                    return `Invoice ${created.invoice.number} raised for ${formatMoneyMinor(created.invoice.totalMinor, created.invoice.currency)}. Collect payment below or later from the invoice.`;
                  })
                }
              >
                Raise invoice
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <CardTitle className="mb-3">Cash desk</CardTitle>
          <ReadSection read={deskRead} label="the cash desk" placeholderClassName="min-h-40">
            {(desk) => (
              <>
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
                    <p className="font-medium">
                      Expected in drawer: {formatMoneyMinor(current.expectedMinor, currency)}
                    </p>
                    <label className="block text-xs font-medium">
                      Counted cash ({currency})
                      <input
                        className={fieldClass}
                        type="number"
                        min="0"
                        step={minorUnitStep(currency)}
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
                          const varianceMinor = await source.closeDesk(
                            majorToMinor(countedMajor, currency),
                            closeNote.trim() || null,
                          );
                          setCountedMajor("");
                          setCloseNote("");
                          return `Cash desk closed. Variance ${formatMoneyMinor(varianceMinor, currency)}.`;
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
                        step={minorUnitStep(currency)}
                        value={floatMajor}
                        onChange={(e) => setFloatMajor(e.target.value)}
                      />
                    </label>
                    <Button
                      onClick={() =>
                        void run(async () => {
                          await source.openDesk(majorToMinor(floatMajor, currency));
                          return "Cash desk opened.";
                        })
                      }
                    >
                      Open cash desk
                    </Button>
                  </div>
                )}
                {desk.recent.length ? (
                  <ul className="mt-4 space-y-1 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-secondary)]">
                    {desk.recent
                      .filter((s) => s.status === "closed")
                      .map((s) => (
                        <li key={s.id}>
                          {formatDateTime(s.closedAt)} · expected {formatMoneyMinor(s.expectedMinor, s.currency)} ·
                          counted {formatMoneyMinor(s.countedMinor ?? 0, s.currency)} · variance{" "}
                          {formatMoneyMinor(s.varianceMinor ?? 0, s.currency)}
                        </li>
                      ))}
                  </ul>
                ) : null}
              </>
            )}
          </ReadSection>
        </Card>
      </div>
    </div>
  );
}
