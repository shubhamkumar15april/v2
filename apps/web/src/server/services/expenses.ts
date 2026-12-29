import type { Context } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";

interface NewExpense {
  id?: string;
  branchId: string;
  category: string;
  /** Minor units; negative only when it reverses another expense. */
  amountMinor: number | string;
  currency: string;
  expenseDate: string;
  supplier: string;
  reference: string | null;
  reverses?: { expenseId: string; reason: string };
  createdBy: string;
}

/** Writes an expense: one typed in, the cost of a delivery, or a reversal. In .NET: IExpenseStore.InsertAsync. */
export async function recordExpense(context: Pick<Context, "db">, expense: NewExpense): Promise<string> {
  const expenseId = expense.id ?? id("exp");
  await insert(context.db, "expenses", {
    id: expenseId,
    branch_id: expense.branchId,
    category: expense.category,
    amount_minor: expense.amountMinor,
    currency: expense.currency,
    expense_date: expense.expenseDate,
    supplier: expense.supplier,
    reference: expense.reference,
    ...(expense.reverses && {
      reverses_expense_id: expense.reverses.expenseId,
      reversal_reason: expense.reverses.reason,
    }),
    created_by: expense.createdBy,
    created_at: new Date(),
  });
  return expenseId;
}
