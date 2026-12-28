// Counter sales in the demo store (WF-50, WF-57/58): products, the cash desk and paying a sale. Pure steps, like demo-desk.ts.
import { formatMoneyMinor } from "@/shared/lib/format";
import { done, refuse, type DemoStep } from "./demo-desk";
import type { DemoCounter, DemoInvoice, DemoPayment, DemoState } from "./types";
import { demoIssuedAs } from "./demo-invoice";

type CashSession = NonNullable<DemoCounter["current"]>;
type SaleItem = DemoCounter["items"][number];

const product = (
  id: string,
  name: string,
  onHand: number,
  salePriceMinor: number | null,
  unitCostMinor: number,
): SaleItem => ({
  id,
  name,
  category: "Shop",
  unit: "pcs",
  reorderThreshold: 5,
  supplier: "",
  unitCostMinor,
  salePriceMinor,
  currency: "INR",
  version: 1,
  onHand,
  status: stockStatus(onHand, 5),
});

const stockStatus = (onHand: number, reorderAt: number) => (onHand <= 0 ? "out" : onHand <= reorderAt ? "low" : "ok");

const START: DemoCounter = {
  items: [
    product("item_demo_1", "Protein bar", 40, 12_000, 8_000),
    product("item_demo_2", "Shaker bottle", 12, 35_000, 21_000),
    product("item_demo_3", "Gym towel", 4, 25_000, 14_000),
    product("item_demo_4", "Lifting straps", 9, null, 18_000),
  ],
  current: null,
  recent: [],
};

/** Cash taken and refunded since the desk opened, from the payments themselves. */
function withCash(state: DemoState, session: CashSession): CashSession {
  const cash = new Set(state.payments.filter((p) => p.method === "cash").map((p) => p.id));
  const since = (at: string) => at >= session.openedAt;
  const cashInMinor = state.payments
    .filter((p) => cash.has(p.id) && since(p.receivedAt))
    .reduce((sum, p) => sum + p.amountMinor, 0);
  const cashOutMinor = state.refunds
    .filter((r) => cash.has(r.paymentId) && since(r.createdAt))
    .reduce((sum, r) => sum + r.amountMinor, 0);
  return {
    ...session,
    cashInMinor,
    cashOutMinor,
    expectedMinor: session.openingFloatMinor + cashInMinor - cashOutMinor,
  };
}

export function readCounter(state: DemoState): DemoCounter {
  const counter = state.counter ?? START;
  return { ...counter, current: counter.current && withCash(state, counter.current) };
}

export function openDesk(state: DemoState, openingFloatMinor: number): DemoStep {
  const counter = readCounter(state);
  if (counter.current) return refuse("The cash desk is already open.");
  const current: CashSession = {
    id: `cash_${Date.now()}`,
    status: "open",
    currency: state.branch.currency,
    openingFloatMinor,
    openedBy: state.activeRole,
    openedAt: new Date().toISOString(),
    cashInMinor: 0,
    cashOutMinor: 0,
    expectedMinor: openingFloatMinor,
    countedMinor: null,
    varianceMinor: null,
    closeNote: null,
    closedBy: null,
    closedAt: null,
  };
  return done({ ...state, counter: { ...counter, current } });
}

export function closeDesk(state: DemoState, countedMinor: number, note: string | null): DemoStep<number> {
  const counter = readCounter(state);
  if (!counter.current) return refuse("The cash desk is not open.");
  const varianceMinor = countedMinor - counter.current.expectedMinor;
  if (varianceMinor !== 0 && !note) return refuse("Add a note explaining the difference.");
  const closed: CashSession = {
    ...counter.current,
    status: "closed",
    countedMinor,
    varianceMinor,
    closeNote: note,
    closedBy: state.activeRole,
    closedAt: new Date().toISOString(),
  };
  const next = { ...counter, current: null, recent: [closed, ...counter.recent].slice(0, 10) };
  return { ok: true, state: { ...state, counter: next }, data: varianceMinor };
}

export function setPrice(state: DemoState, itemId: string, salePriceMinor: number | null): DemoStep {
  const counter = readCounter(state);
  const items = counter.items.map((i) => (i.id === itemId ? { ...i, salePriceMinor, version: i.version + 1 } : i));
  return done({ ...state, counter: { ...counter, items } });
}

export function sell(
  state: DemoState,
  memberId: string,
  lines: { itemId: string; quantity: number }[],
): DemoStep<DemoInvoice> {
  const counter = readCounter(state);
  const rows = lines.flatMap((line) => {
    const item = counter.items.find((i) => i.id === line.itemId);
    return item && item.salePriceMinor !== null
      ? [{ item, unitMinor: item.salePriceMinor, quantity: line.quantity }]
      : [];
  });
  if (rows.length === 0 || rows.length < lines.length) return refuse("Choose products that are for sale.");
  const short = rows.find((row) => row.quantity > row.item.onHand);
  if (short) return refuse(`Only ${short.item.onHand} ${short.item.unit} of ${short.item.name} in stock.`);
  const seq = state.invoiceSeq + 1;
  const totalMinor = rows.reduce((sum, row) => sum + row.unitMinor * row.quantity, 0);
  const invoice: DemoInvoice = {
    id: `inv_demo_${seq}`,
    memberId,
    membershipId: null,
    number: `INV-2026-${String(seq).padStart(6, "0")}`,
    issueDate: state.todayGymDay,
    dueDate: state.todayGymDay,
    status: totalMinor > 0 ? "open" : "paid",
    totalMinor,
    currency: state.branch.currency,
    voidReason: null,
    issuedAs: demoIssuedAs(
      state.branch,
      state.members.find((m) => m.id === memberId),
    ),
    lines: rows.map((row, i) => ({
      id: `il_demo_${seq}_${i}`,
      description: row.item.name,
      quantity: row.quantity,
      unitPriceMinor: row.unitMinor,
      amountMinor: row.unitMinor * row.quantity,
    })),
  };
  const items = counter.items.map((item) => {
    const sold = rows.find((row) => row.item.id === item.id)?.quantity ?? 0;
    const onHand = item.onHand - sold;
    return { ...item, onHand, status: stockStatus(onHand, item.reorderThreshold) };
  });
  const next = { ...state, invoiceSeq: seq, invoices: [invoice, ...state.invoices], counter: { ...counter, items } };
  return { ok: true, state: next, data: invoice };
}

/** Takes payment for one sale: the money goes to that invoice, not to the member's oldest dues. */
export function paySale(
  state: DemoState,
  invoiceId: string,
  input: { amountMinor: number; method: string; externalReference: string | null },
): DemoStep {
  const invoice = state.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return refuse("Invoice not found.");
  if (input.amountMinor > invoice.totalMinor)
    return refuse(`The invoice is for ${formatMoneyMinor(invoice.totalMinor, invoice.currency)}.`);
  const receivedAt = new Date().toISOString();
  const payment: DemoPayment = {
    id: `pay_${Date.now()}`,
    memberId: invoice.memberId,
    amountMinor: input.amountMinor,
    currency: invoice.currency,
    method: input.method as DemoPayment["method"],
    receivedAt,
    externalReference: input.externalReference,
  };
  const status = input.amountMinor >= invoice.totalMinor ? "paid" : "partially_paid";
  return done({
    ...state,
    payments: [payment, ...state.payments],
    allocations: [
      ...state.allocations,
      {
        id: `al_${payment.id}`,
        paymentId: payment.id,
        invoiceId,
        amountMinor: input.amountMinor,
        refundId: null,
        reason: null,
        createdAt: receivedAt,
      },
    ],
    invoices: state.invoices.map((i) => (i.id === invoiceId ? { ...i, status } : i)),
  });
}
