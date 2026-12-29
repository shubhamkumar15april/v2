// Expenses API for the operations module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import { isWaiting, type Approval, type ApprovalRequested } from "@/shared/api/approvals";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

export type Expense = components["schemas"]["ExpenseDto"];
export type ExpensePage = components["schemas"]["ExpensePageDto"];

export interface ExpenseQuery {
  limit: number;
  q?: string;
  cursor?: string | null;
}

export interface NewExpense {
  category: string;
  amountMinor: number;
  expenseDate: string | null;
  supplier: string;
  reference: string | null;
}

export async function listExpenses(apiFetch: ApiFetch, query: ExpenseQuery): Promise<ExpensePage> {
  const { data } = await apiFetch<ExpensePage>(`/api/v1/expenses${toQueryString({ ...query })}`);
  return data;
}

/** Null when it is recorded; otherwise what now waits for a second person. */
export async function createExpense(apiFetch: ApiFetch, input: NewExpense): Promise<Approval | null> {
  const { data } = await withWriteAttempt("POST /expenses", input, (idempotencyKey) =>
    apiFetch<object | ApprovalRequested>("/api/v1/expenses", { method: "POST", idempotencyKey, body: input }),
  );
  return isWaiting(data) ? data.approval : null;
}

/** Voids an expense by appending a negative reversal (the ledger is append-only). */
export async function voidExpense(apiFetch: ApiFetch, expenseId: string, reason: string): Promise<void> {
  await apiFetch(`/api/v1/expenses/${encodeURIComponent(expenseId)}/void`, { method: "POST", body: { reason } });
}
