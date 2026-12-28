import type { components } from "@/generated/api-schema";
import { day } from "./demo-answer-parts";
import type { DemoInvoice, DemoState } from "./types";

type Dto = components["schemas"];

/** Days before and after today that a membership counts as due for renewal, as the branch's default policy says. */
const RENEWAL_WINDOW_DAYS = 14;

const METHODS: Record<string, string> = {
  cash: "Cash",
  upi_manual: "UPI",
  card_manual: "Card",
  bank_transfer: "Bank transfer",
  razorpay: "Online",
  other: "Other",
};

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  while (`${year}-${String(month).padStart(2, "0")}` <= to.slice(0, 7)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  return months;
}

/** What is still owed on an invoice. */
export function outstanding(state: DemoState, invoice: DemoInvoice): number {
  if (invoice.status === "void") return 0;
  const paid = state.allocations.filter((a) => a.invoiceId === invoice.id).reduce((sum, a) => sum + a.amountMinor, 0);
  return Math.max(invoice.totalMinor - paid, 0);
}

/** The rule of the membership status report (`server/features/reports.ts`), without grace days. */
export function accessStatus(state: DemoState, memberId: string): string {
  const today = state.todayGymDay;
  const own = state.memberships.filter((s) => s.memberId === memberId);
  if (own.some((s) => s.status === "active" && s.startDate <= today && s.endDate >= today)) return "active";
  if (own.some((s) => s.status === "frozen")) return "frozen";
  if (own.some((s) => s.status === "scheduled" && s.startDate > today)) return "scheduled";
  return own.length > 0 ? "expired" : "none";
}

/**
 * The reports, worked out from the demo's own records so that they agree with its lists. They have no fixed shape in
 * the contract; the fields and rules are those of `server/features/reports.ts`.
 */
export function demoReport(
  name: string,
  query: URLSearchParams,
  state: DemoState,
  sources: { expenses: Dto["ExpenseDto"][]; funnel: Record<string, number> },
): Record<string, unknown> | null {
  const today = state.todayGymDay;
  const from = query.get("from") ?? day(-29);
  const to = query.get("to") ?? day();
  const { timeZone, currency } = state.branch;
  const window = { report: name, timeZone, from, to };
  const money = { ...window, currency };
  const sum = <K extends string>(rows: readonly Record<K, number>[], key: K) => rows.reduce((n, r) => n + r[key], 0);
  const inPeriod = (date: string) => date >= from && date <= to;
  const localDay = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dayOf = (instant: string) => localDay.format(new Date(instant));
  const who = (memberId: string) => {
    const m = state.members.find((member) => member.id === memberId);
    return { memberCode: m?.memberCode ?? "", memberName: m ? `${m.firstName} ${m.lastName}` : "" };
  };
  const payments = state.payments.filter((p) => inPeriod(dayOf(p.receivedAt)));
  const refunds = state.refunds.filter((r) => inPeriod(dayOf(r.createdAt)));
  const expenses = sources.expenses.filter((e) => inPeriod(e.expenseDate));

  switch (name) {
    case "cash_summary": {
      const rows = [
        ...payments.map((p) => ({
          kind: "payment",
          id: p.id,
          amountMinor: p.amountMinor,
          currency: null,
          method: p.method,
          timestamp: p.receivedAt,
        })),
        ...refunds.map((r) => ({
          kind: "refund",
          id: r.id,
          amountMinor: r.amountMinor,
          currency: null,
          method: state.payments.find((p) => p.id === r.paymentId)?.method ?? "other",
          timestamp: r.createdAt,
        })),
      ].sort((a, b) => a.kind.localeCompare(b.kind) || a.timestamp.localeCompare(b.timestamp));
      const grossPaymentsMinor = sum(payments, "amountMinor");
      const refundsMinor = sum(refunds, "amountMinor");
      return { ...money, grossPaymentsMinor, refundsMinor, netCashMinor: grossPaymentsMinor - refundsMinor, rows };
    }
    case "outstanding_balances": {
      const rows = state.invoices
        .map((i) => ({
          id: i.id,
          number: i.number,
          memberId: i.memberId,
          dueDate: i.dueDate,
          totalMinor: i.totalMinor,
          outstandingMinor: outstanding(state, i),
          currency: i.currency,
        }))
        .filter((row) => row.outstandingMinor > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      return { ...money, totalOutstandingMinor: sum(rows, "outstandingMinor"), rows };
    }
    case "membership_status":
      return {
        ...window,
        asOf: today,
        rows: state.members
          .filter((m) => m.status !== "anonymized")
          .map((m) => ({
            id: m.id,
            memberCode: m.memberCode,
            name: `${m.firstName} ${m.lastName}`,
            accessStatus: accessStatus(state, m.id),
          })),
      };
    case "renewals":
      return {
        ...window,
        rows: state.memberships
          .filter((s) => (s.status === "active" || s.status === "expired") && !s.cancelEffectiveDate)
          .filter(
            (s) =>
              s.endDate >= addDays(today, -RENEWAL_WINDOW_DAYS) && s.endDate <= addDays(today, RENEWAL_WINDOW_DAYS),
          )
          .sort((a, b) => a.endDate.localeCompare(b.endDate))
          .map((s) => ({
            membershipId: s.id,
            memberId: s.memberId,
            ...who(s.memberId),
            endDate: s.endDate,
            status: s.status,
          })),
      };
    case "attendance":
      return {
        ...window,
        rows: state.attendance
          .filter((a) => inPeriod(a.gymDay))
          .sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt))
          .map((a) => ({
            id: a.id,
            ...who(a.memberId),
            gymDay: a.gymDay,
            source: a.source,
            checkedInAt: a.checkedInAt,
          })),
      };
    case "class_bookings":
      return {
        ...window,
        rows: state.bookings
          .flatMap((b) => {
            const cls = state.classes.find((c) => c.id === b.classId);
            return cls && inPeriod(dayOf(cls.startsAt))
              ? [{ id: b.id, className: cls.name, startsAt: cls.startsAt, ...who(b.memberId), status: b.status }]
              : [];
          })
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      };
    case "expenses":
      return {
        ...money,
        netExpensesMinor: sum(expenses, "amountMinor"),
        rows: expenses.map(({ id, category, supplier, amountMinor, currency: paidIn, expenseDate, reference }) => ({
          id,
          category,
          amountMinor,
          currency: paidIn,
          expenseDate,
          supplier,
          reference,
        })),
      };
    case "lead_funnel":
      return {
        ...window,
        activitiesCount: 9,
        stages: Object.entries(sources.funnel).map(([stage, count]) => ({ stage, count })),
      };
    case "monthly_accounts": {
      const rows = monthsBetween(from, to).map((month) => {
        const received = payments.filter((p) => dayOf(p.receivedAt).startsWith(month));
        const by = (method: string) =>
          sum(
            received.filter((p) => p.method === method),
            "amountMinor",
          );
        const receivedMinor = sum(received, "amountMinor");
        const refundsMinor = sum(
          refunds.filter((r) => dayOf(r.createdAt).startsWith(month)),
          "amountMinor",
        );
        const expensesMinor = sum(
          expenses.filter((e) => e.expenseDate.startsWith(month)),
          "amountMinor",
        );
        return {
          month,
          cashMinor: by("cash"),
          upiMinor: by("upi_manual"),
          cardMinor: by("card_manual"),
          bankTransferMinor: by("bank_transfer"),
          onlineMinor: by("razorpay"),
          otherMinor: by("other"),
          receivedMinor,
          refundsMinor,
          expensesMinor,
          balanceMinor: receivedMinor - refundsMinor - expensesMinor,
        };
      });
      return {
        ...money,
        excelAvailable: false,
        totalReceivedMinor: sum(rows, "receivedMinor"),
        totalRefundsMinor: sum(rows, "refundsMinor"),
        totalExpensesMinor: sum(rows, "expensesMinor"),
        totalBalanceMinor: sum(rows, "balanceMinor"),
        rows,
      };
    }
    case "day_book": {
      const invoiceOf = (paymentId: string) => {
        const invoiceId = state.allocations.find((a) => a.paymentId === paymentId)?.invoiceId;
        return state.invoices.find((i) => i.id === invoiceId)?.number ?? null;
      };
      const rows = [
        ...payments.map((p) => ({
          date: dayOf(p.receivedAt),
          type: "Payment",
          detail: METHODS[p.method] ?? "Other",
          party: who(p.memberId).memberCode,
          invoice: invoiceOf(p.id),
          reference: p.externalReference,
          note: null as string | null,
          moneyInMinor: p.amountMinor,
          moneyOutMinor: 0,
        })),
        ...refunds.map((r) => {
          const paid = state.payments.find((p) => p.id === r.paymentId);
          return {
            date: dayOf(r.createdAt),
            type: "Refund",
            detail: METHODS[paid?.method ?? "other"] ?? "Other",
            party: paid ? who(paid.memberId).memberCode : "",
            invoice: invoiceOf(r.paymentId),
            reference: null,
            note: r.reason,
            moneyInMinor: 0,
            moneyOutMinor: r.amountMinor,
          };
        }),
        ...expenses.map((e) => ({
          date: e.expenseDate,
          type: "Expense",
          detail: e.category,
          party: e.supplier ?? "",
          invoice: null,
          reference: e.reference,
          note: null,
          moneyInMinor: 0,
          moneyOutMinor: e.amountMinor,
        })),
      ].sort((a, b) => a.date.localeCompare(b.date));
      return {
        ...money,
        totalMoneyInMinor: sum(rows, "moneyInMinor"),
        totalMoneyOutMinor: sum(rows, "moneyOutMinor"),
        rows,
      };
    }
    default:
      return null;
  }
}
