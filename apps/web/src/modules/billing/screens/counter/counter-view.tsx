"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Minus, Package, Plus } from "lucide-react";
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

/** One figure of the cash desk; the strong one is what the drawer should hold. */
function DeskLine({ term, value, strong = false }: { term: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-baseline justify-between gap-x-3",
        strong && "border-t border-[var(--color-border)] pt-3",
      )}
    >
      <dt className={strong ? "font-medium" : "text-[var(--color-text-secondary)]"}>{term}</dt>
      <dd className={cn("tabular-nums", strong ? "text-base font-semibold" : "font-medium")}>{value}</dd>
    </div>
  );
}

function RecentClosings({ sessions }: { sessions: CashDesk["recent"] }) {
  if (sessions.length === 0) return null;
  return (
    <section aria-labelledby="recent-closings" className="mt-5 border-t border-[var(--color-border)] pt-4">
      <h3 id="recent-closings" className="mb-2 text-xs font-medium text-[var(--color-text-secondary)]">
        Recent closings
      </h3>
      <ul className="space-y-3 text-xs">
        {sessions.map((s) => (
          <li key={s.id}>
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium">
              <span>{formatDateTime(s.closedAt)}</span>
              <span className={cn("tabular-nums", s.varianceMinor && "text-[var(--color-warning-text)]")}>
                {s.varianceMinor ? `Variance ${formatMoneyMinor(s.varianceMinor, s.currency)}` : "No variance"}
              </span>
            </p>
            <p className="mt-0.5 text-[var(--color-text-secondary)] tabular-nums">
              Expected {formatMoneyMinor(s.expectedMinor, s.currency)}, counted{" "}
              {formatMoneyMinor(s.countedMinor ?? 0, s.currency)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STEP_CLASS =
  "flex w-11 shrink-0 items-center justify-center text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-40 disabled:hover:bg-transparent sm:w-9";

/** How many of a product: one less, the number to type, one more; never more than there is in stock. */
function QuantityStepper({
  name,
  value,
  max,
  onChange,
}: {
  name: string;
  value: number;
  max: number;
  onChange: (quantity: number) => void;
}) {
  return (
    <div
      role="group"
      aria-label={name}
      className="flex min-h-11 w-34 overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] sm:min-h-10"
    >
      <button
        type="button"
        aria-label={`One less ${name}`}
        disabled={value <= 0}
        onClick={() => onChange(value - 1)}
        className={STEP_CLASS}
      >
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <WholeNumberInput
        aria-label={`Quantity of ${name}`}
        disabled={max <= 0}
        className="w-full min-w-0 flex-1 bg-transparent text-center text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-40"
        value={String(value)}
        onValueChange={(text) => onChange(Number(text))}
      />
      <button
        type="button"
        aria-label={`One more ${name}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className={STEP_CLASS}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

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

  const pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
  const setQuantity = (item: SaleItem, quantity: number) =>
    setCart((c) => ({ ...c, [item.id]: Math.max(0, Math.min(item.onHand, quantity)) }));

  /** One line per product; prices, quantities and amounts each keep a column of their own. */
  const columns = pricing
    ? "@3xl:grid-cols-[minmax(0,1fr)_13rem_8.5rem_6rem]"
    : "@3xl:grid-cols-[minmax(0,1fr)_6rem_8.5rem_6rem]";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Counter sales"
        subtitle="Sell products to members and keep the cash drawer in step"
        actions={management ? <EditModeSwitch mode={edit} label="Edit prices" /> : undefined}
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
          <CardTitle className="mb-4">Sell products</CardTitle>
          <div className="space-y-4">
            <MemberCombobox id="sale-member" label="Member" required value={memberId} onChange={setMemberId} />
            <ReadSection read={catalogRead} label="products" rows={3}>
              {() =>
                catalog.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--color-border)] px-4 py-8 text-center">
                    <Package className="h-6 w-6 text-[var(--color-text-secondary)]" aria-hidden="true" />
                    <p className="text-sm font-medium">No products yet</p>
                    <p className="max-w-sm text-sm text-[var(--color-text-secondary)]">
                      Products and their stock are kept in{" "}
                      <Link
                        href="/inventory"
                        className="font-medium text-[var(--color-accent-text)] underline underline-offset-2"
                      >
                        Inventory
                      </Link>
                      .
                    </p>
                  </div>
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
                      {pricing ? <span>New price</span> : <span className="text-right">Price</span>}
                      <span className="text-center">Quantity</span>
                      <span className="text-right">Amount</span>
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
                              {/* The price has its own column when there is room for one and it is not being changed. */}
                              <span className={pricing ? undefined : "@3xl:hidden"}>
                                {item.salePriceMinor === null
                                  ? "Not for sale"
                                  : formatMoneyMinor(item.salePriceMinor, item.currency)}
                                {" · "}
                              </span>
                              {item.onHand > 0 ? `${item.onHand} ${item.unit} in stock` : "Out of stock"}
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
                          ) : (
                            <span className="hidden text-right tabular-nums @3xl:block">
                              {item.salePriceMinor === null ? (
                                <span className="text-xs text-[var(--color-text-secondary)]">Not for sale</span>
                              ) : (
                                formatMoneyMinor(item.salePriceMinor, item.currency)
                              )}
                            </span>
                          )}
                          {item.salePriceMinor !== null ? (
                            <>
                              <QuantityStepper
                                name={item.name}
                                value={cart[item.id] ?? 0}
                                max={item.onHand}
                                onChange={(quantity) => setQuantity(item, quantity)}
                              />
                              <span
                                className={cn(
                                  "min-w-20 text-right font-medium tabular-nums",
                                  !cart[item.id] && "text-[var(--color-text-secondary)]",
                                )}
                              >
                                {formatMoneyMinor(item.salePriceMinor * (cart[item.id] ?? 0), item.currency)}
                              </span>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </>
                )
              }
            </ReadSection>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
              <div>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {pieces === 0 ? "Total" : `Total for ${pieces} ${pieces === 1 ? "item" : "items"}`}
                </p>
                <p className="font-display text-xl font-semibold tabular-nums">{formatMoneyMinor(total, currency)}</p>
              </div>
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
          <div className="mb-4 flex items-center justify-between gap-3">
            <CardTitle>Cash desk</CardTitle>
            {deskRead.data ? (
              <StatusBadge tone={current ? "active" : "neutral"} label={current ? "Open" : "Closed"} />
            ) : null}
          </div>
          <ReadSection read={deskRead} label="the cash desk" rows={5}>
            {(desk) => (
              <>
                {current ? (
                  <div className="space-y-4 text-sm">
                    <dl className="space-y-2">
                      <DeskLine term="Opened" value={formatDateTime(current.openedAt)} />
                      <DeskLine term="Opening float" value={formatMoneyMinor(current.openingFloatMinor, currency)} />
                      <DeskLine term="Cash in" value={formatMoneyMinor(current.cashInMinor, currency)} />
                      <DeskLine term="Cash out" value={formatMoneyMinor(current.cashOutMinor, currency)} />
                      <DeskLine
                        term="Expected in drawer"
                        value={formatMoneyMinor(current.expectedMinor, currency)}
                        strong
                      />
                    </dl>
                    <label className="grid gap-1.5 text-xs font-medium">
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
                    <label className="grid gap-1.5 text-xs font-medium">
                      Note (required if the count differs)
                      <input
                        className={fieldClass}
                        maxLength={500}
                        value={closeNote}
                        onChange={(e) => setCloseNote(e.target.value)}
                      />
                    </label>
                    <Button
                      className="w-full"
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
                  <div className="space-y-4">
                    <p className="text-sm text-[var(--color-text-secondary)]">
                      Count the cash in the drawer and open the desk before taking cash.
                    </p>
                    <label className="grid gap-1.5 text-xs font-medium">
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
                      className="w-full"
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
                <RecentClosings sessions={desk.recent.filter((s) => s.status === "closed")} />
              </>
            )}
          </ReadSection>
        </Card>
      </div>
    </div>
  );
}
