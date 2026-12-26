// The two account reports behind GET /reports/{name}: `monthly_accounts` (money per month) and `day_book` (every
// payment, refund and expense). Both count a payment on the day it was received, a refund on the day it was recorded
// and an expense on its own date, in the branch's time zone, so their totals agree.
//
// monthly_accounts comes from the analytics rollups when they are switched on (ADR 0009). The rollups hold daily
// totals only, never single payments, so the day book always reads the ledgers.
import { currencyDigits } from "@/shared/lib/money";
import type { MonthlyAccountFact } from "../platform/analytics";

export interface AccountWindow {
  branchId: string;
  from: string;
  to: string;
  timeZone: string;
  currency: string;
  /** CSV shows amounts in major units (rupees), because people open it in a spreadsheet; JSON keeps minor units. */
  csv: boolean;
}

export interface AccountReport {
  sql: string;
  values: string[];
  columns: string[];
  keys: string[];
  filename: string;
  /** Total name in the JSON answer → the row field it adds up. */
  totals: Record<string, string>;
}

const received = "coalesce(sum(amount) FILTER (WHERE kind='payment'),0)";
const byMethod = (method: string) => `coalesce(sum(amount) FILTER (WHERE kind='payment' AND method='${method}'),0)`;

/** A minor-unit expression as the format needs it. */
function money(expression: string, w: AccountWindow): string {
  if (!w.csv) return `(${expression})::float8`;
  const digits = currencyDigits(w.currency);
  return `round((${expression})::numeric/${10 ** digits},${digits})`;
}

/** Month totals; `facts` are the analytics service's answer, or null to read the ledgers. */
export function monthlyAccounts(w: AccountWindow, facts: MonthlyAccountFact[] | null): AccountReport {
  const inWindow = (column: string) =>
    `${column} >= ($1::date::timestamp AT TIME ZONE $4) AND ${column} < (($2::date+1)::timestamp AT TIME ZONE $4)`;
  const source = facts
    ? "SELECT month,kind,method,amount FROM jsonb_to_recordset($3::jsonb) AS f(month text,kind text,method text,amount numeric)"
    : `SELECT to_char(received_at AT TIME ZONE $4,'YYYY-MM') AS month,'payment' AS kind,method::text AS method,sum(amount_minor) AS amount
        FROM forge.payments WHERE branch_id=$3 AND ${inWindow("received_at")} GROUP BY 1,3
      UNION ALL SELECT to_char(created_at AT TIME ZONE $4,'YYYY-MM'),'refund',NULL,sum(amount_minor)
        FROM forge.refunds WHERE branch_id=$3 AND ${inWindow("created_at")} GROUP BY 1
      UNION ALL SELECT to_char(expense_date,'YYYY-MM'),'expense',NULL,sum(amount_minor)
        FROM forge.expenses WHERE branch_id=$3 AND expense_date BETWEEN $1::date AND $2::date GROUP BY 1`;
  return {
    sql: `WITH facts AS (${source}),
      months AS (SELECT to_char(m,'YYYY-MM') AS month
        FROM generate_series(date_trunc('month',$1::date::timestamp),$2::date::timestamp,interval '1 month') m),
      totals AS (SELECT month,${byMethod("cash")} AS cash,${byMethod("upi_manual")} AS upi,${byMethod("card_manual")} AS card,
        ${byMethod("bank_transfer")} AS bank,${byMethod("razorpay")} AS online,${received} AS received,
        coalesce(sum(amount) FILTER (WHERE kind='refund'),0) AS refunds,
        coalesce(sum(amount) FILTER (WHERE kind='expense'),0) AS expenses
        FROM months LEFT JOIN facts USING (month) GROUP BY month)
      SELECT month,${money("cash", w)} AS "cashMinor",${money("upi", w)} AS "upiMinor",${money("card", w)} AS "cardMinor",
        ${money("bank", w)} AS "bankTransferMinor",${money("online", w)} AS "onlineMinor",
        ${money("received-cash-upi-card-bank-online", w)} AS "otherMinor",${money("received", w)} AS "receivedMinor",
        ${money("refunds", w)} AS "refundsMinor",${money("expenses", w)} AS "expensesMinor",
        ${money("received-refunds-expenses", w)} AS "balanceMinor" FROM totals ORDER BY month`,
    values: facts ? [w.from, w.to, JSON.stringify(facts)] : [w.from, w.to, w.branchId, w.timeZone],
    columns: [
      "month",
      "cash",
      "upi",
      "card",
      "bank_transfer",
      "online",
      "other",
      "received",
      "refunds",
      "expenses",
      "balance",
    ],
    keys: [
      "month",
      "cashMinor",
      "upiMinor",
      "cardMinor",
      "bankTransferMinor",
      "onlineMinor",
      "otherMinor",
      "receivedMinor",
      "refundsMinor",
      "expensesMinor",
      "balanceMinor",
    ],
    filename: `forge-accounts-by-month-${w.from}-to-${w.to}.csv`,
    totals: {
      totalReceivedMinor: "receivedMinor",
      totalRefundsMinor: "refundsMinor",
      totalExpensesMinor: "expensesMinor",
      totalBalanceMinor: "balanceMinor",
    },
  };
}

const methodName = `CASE p.method WHEN 'cash' THEN 'Cash' WHEN 'upi_manual' THEN 'UPI' WHEN 'card_manual' THEN 'Card'
  WHEN 'bank_transfer' THEN 'Bank transfer' WHEN 'razorpay' THEN 'Online (Razorpay)' ELSE 'Other' END`;
const invoiceNumbers = `(SELECT string_agg(DISTINCT i.number,' ' ORDER BY i.number) FROM forge.payment_allocations a
  JOIN forge.invoices i ON i.id=a.invoice_id WHERE a.payment_id=p.id)`;

/** One row per payment, refund and expense. A reversed expense is a negative amount going out. */
export function dayBook(w: AccountWindow): AccountReport {
  const inWindow = (column: string) =>
    `${column} >= ($2::date::timestamp AT TIME ZONE $4) AND ${column} < (($3::date+1)::timestamp AT TIME ZONE $4)`;
  return {
    sql: `SELECT to_char(p.received_at AT TIME ZONE $4,'YYYY-MM-DD') AS date,'Payment' AS type,${methodName} AS detail,
        ${invoiceNumbers} AS invoice,p.external_reference::text AS reference,m.member_code::text AS party,NULL::text AS note,
        ${money("p.amount_minor", w)} AS "moneyInMinor",${money("NULL::bigint", w)} AS "moneyOutMinor",p.id
        FROM forge.payments p LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
        WHERE p.branch_id=$1 AND ${inWindow("p.received_at")}
      UNION ALL SELECT to_char(r.created_at AT TIME ZONE $4,'YYYY-MM-DD'),'Refund',${methodName},${invoiceNumbers},
        p.external_reference,m.member_code,r.reason,${money("NULL::bigint", w)},${money("r.amount_minor", w)},r.id
        FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id AND p.branch_id=r.branch_id
        LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
        WHERE r.branch_id=$1 AND ${inWindow("r.created_at")}
      UNION ALL SELECT e.expense_date::text,CASE WHEN e.reverses_expense_id IS NULL THEN 'Expense' ELSE 'Expense reversal' END,
        e.category,NULL,e.reference,e.supplier,e.reversal_reason,${money("NULL::bigint", w)},${money("e.amount_minor", w)},e.id
        FROM forge.expenses e WHERE e.branch_id=$1 AND e.expense_date BETWEEN $2::date AND $3::date
      ORDER BY 1,2,10`,
    values: [w.branchId, w.from, w.to, w.timeZone],
    columns: ["date", "type", "detail", "invoice", "reference", "party", "note", "money_in", "money_out", "forge_id"],
    keys: ["date", "type", "detail", "invoice", "reference", "party", "note", "moneyInMinor", "moneyOutMinor", "id"],
    filename: `forge-day-book-${w.from}-to-${w.to}.csv`,
    totals: { totalMoneyInMinor: "moneyInMinor", totalMoneyOutMinor: "moneyOutMinor" },
  };
}
