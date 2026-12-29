import "server-only";
import type { Context } from "../api/context";
import { integer, object, string } from "../api/input";
import { conflict, invalid, missing } from "../domain/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { allocatedSql } from "./balance-rules";

/** Shared by everything that writes payments, allocations and refunds. */
export type Allocation = { invoiceId: string; amountMinor: number };
export type LedgerInvoice = {
  id: string;
  number: string;
  memberId: string;
  dueDate: string;
  totalMinor: string;
  allocatedMinor: string;
  status: string;
  currency: string;
  version: number;
};
export type LedgerPayment = {
  id: string;
  memberId: string;
  amountMinor: string;
  currency: string;
  method: string;
  externalReference: string | null;
};
/** Whose branch, and who the rows are recorded by. */
export type LedgerActor = { branchId: string; userId: string };

export function amountRows(raw: unknown): Allocation[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 100) invalid("At least one positive allocation is required.");
  return raw.map((value) => {
    const row = object(value);
    return {
      invoiceId: string(row.invoiceId, "invoiceId", 64),
      amountMinor: integer(row.amountMinor, "amountMinor", 1),
    };
  });
}

export async function lockInvoices(context: Context, branchId: string, ids: string[]): Promise<LedgerInvoice[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  await context.db.rows(
    `
    SELECT id FROM forge.invoices WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE
  `,
    [branchId, unique],
  );
  const rows = await readInvoices(context, branchId, unique);
  if (rows.length !== unique.length) missing("Invoice not found.");
  return rows;
}

/** Locks the member's invoices that a payment can still go to. Read after the lock, so the amounts are the latest. */
export async function lockPayableInvoices(
  context: Context,
  branchId: string,
  memberId: string,
  currency: string,
): Promise<LedgerInvoice[]> {
  const locked = await context.db.rows<{ id: string }>(
    `
    SELECT id FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND currency=$3 AND status NOT IN ('void','paid')
    ORDER BY id FOR UPDATE
  `,
    [branchId, memberId, currency],
  );
  return locked.length
    ? readInvoices(
        context,
        branchId,
        locked.map((row) => row.id),
      )
    : [];
}

function readInvoices(context: Context, branchId: string, ids: string[]) {
  return context.db.rows<LedgerInvoice>(
    `
    SELECT i.id,i.number,i.member_id AS "memberId",i.currency,i.status,i.version,i.due_date AS "dueDate",i.total_minor AS "totalMinor",
      ${allocatedSql()} AS "allocatedMinor"
    FROM forge.invoices i WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY i.due_date,i.id
  `,
    [branchId, ids],
  );
}

/**
 * Called right before cash is written: the time to write it at. A cash desk that is being closed is waited for, so the
 * cash counts either in the desk being closed or after it, never in neither. Cash saved side by side does not wait.
 */
export async function cashTime(context: Context, branchId: string): Promise<Date> {
  await context.db.rows("SELECT id FROM forge.cash_sessions WHERE branch_id=$1 AND status='open' FOR SHARE", [
    branchId,
  ]);
  return new Date();
}

export async function lockPayment(context: Context, branchId: string, paymentId: string): Promise<LedgerPayment> {
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`payment:${branchId}:${paymentId}`]);
  const payment = await context.db.one<LedgerPayment>(
    `
    SELECT id,member_id AS "memberId",amount_minor AS "amountMinor",currency,method,external_reference AS "externalReference"
    FROM forge.payments WHERE id=$1 AND branch_id=$2
  `,
    [paymentId, branchId],
  );
  if (!payment) missing("Payment not found.");
  return payment;
}

export async function ledgers(context: Context, paymentId: string) {
  const amounts = await context.db.rows<{ invoice_id: string; net: string }>(
    "SELECT invoice_id,sum(amount_minor) AS net FROM forge.payment_allocations WHERE payment_id=$1 GROUP BY invoice_id",
    [paymentId],
  );
  const refunds = await context.db.one<{ total: string }>(
    "SELECT coalesce(sum(amount_minor),0) AS total FROM forge.refunds WHERE payment_id=$1",
    [paymentId],
  );
  return {
    allocationByInvoice: new Map(amounts.map((amount) => [amount.invoice_id, BigInt(amount.net)])),
    allocated: amounts.reduce((sum, amount) => sum + BigInt(amount.net), 0n),
    refunded: BigInt(refunds?.total ?? 0),
  };
}

/** Refuses a refund that is more than is left of the payment, or whose invoice split does not add up. */
export async function checkRefund(
  context: Context,
  payment: LedgerPayment,
  amountMinor: number,
  deallocations: Allocation[],
) {
  const { allocated, refunded, allocationByInvoice } = await ledgers(context, payment.id);
  const original = BigInt(payment.amountMinor);
  const refundAmount = BigInt(amountMinor);
  if (refundAmount > original - refunded)
    conflict("Refund exceeds remaining refundable amount.", "refund-exceeds-payment");
  const credit = original - allocated - refunded;
  const required = refundAmount > credit ? refundAmount - credit : 0n;
  const deallocated = deallocations.reduce((sum, item) => sum + BigInt(item.amountMinor), 0n);
  if (required !== deallocated)
    invalid("Deallocation sum must equal the portion of the refund exceeding unallocated credit.");
  for (const item of deallocations) {
    const balance = (allocationByInvoice.get(item.invoiceId) ?? 0n) - BigInt(item.amountMinor);
    if (balance < 0n) invalid("Deallocation exceeds the net amount allocated to an invoice from this payment.");
    allocationByInvoice.set(item.invoiceId, balance);
  }
  return {
    remainingRefundableMinor: Number(original - refunded - refundAmount),
    unallocatedMinor: Number(credit + deallocated - refundAmount),
  };
}

interface NewPayment {
  memberId: string;
  amountMinor: number;
  currency: string;
  method: string;
  externalReference: string | null;
  /** When the money came in, if that was not now. */
  receivedAt?: Date | string | null;
}

/**
 * Records money that came in and what it pays for: the one way in, for the desk and for online payments alike. The
 * invoices must be locked and the allocations checked against what is left to pay. In .NET: IPaymentRecorder.RecordAsync.
 */
export async function recordPayment(context: Context, actor: LedgerActor, payment: NewPayment, requests: Allocation[]) {
  const paymentId = id("pay");
  const savedAt = payment.method === "cash" ? await cashTime(context, actor.branchId) : new Date();
  await insert(context.db, "payments", {
    id: paymentId,
    branch_id: actor.branchId,
    member_id: payment.memberId,
    amount_minor: payment.amountMinor,
    currency: payment.currency,
    method: payment.method,
    received_at: payment.receivedAt ?? savedAt,
    external_reference: payment.externalReference,
    recorded_by: actor.userId,
    created_at: savedAt,
  });
  return { paymentId, allocations: await insertAllocations(context, actor, paymentId, requests) };
}

export async function insertAllocations(
  context: Context,
  actor: LedgerActor,
  paymentId: string,
  requests: Allocation[],
  refund?: { id: string; reason: string },
) {
  const allocs = requests.map((item) => ({
    ...item,
    amountMinor: refund ? -item.amountMinor : item.amountMinor,
    id: id("al"),
  }));
  if (!allocs.length) return allocs;
  // One trip. The sum over the table cannot see the rows this same statement adds, so they are added to it.
  await context.db.rows(
    `
    WITH added AS (
      INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,refund_id,reason,created_by,created_at)
      SELECT a.id,$1,$2,a.invoice_id,a.amount_minor,$3,$4,$5,now()
      FROM unnest($6::text[],$7::text[],$8::bigint[]) a(id,invoice_id,amount_minor)
      RETURNING invoice_id,amount_minor)
    UPDATE forge.invoices i SET status=CASE WHEN totals.net<=0 THEN 'open'
      WHEN totals.net>=i.total_minor THEN 'paid' ELSE 'partially_paid' END
    FROM (SELECT a.invoice_id,sum(a.amount_minor)+coalesce((SELECT sum(p.amount_minor)
        FROM forge.payment_allocations p WHERE p.invoice_id=a.invoice_id),0) AS net
      FROM added a GROUP BY a.invoice_id) totals
    WHERE i.id=totals.invoice_id AND i.branch_id=$1 AND i.status<>'void'
  `,
    [
      actor.branchId,
      paymentId,
      refund?.id ?? null,
      refund?.reason ?? null,
      actor.userId,
      allocs.map((row) => row.id),
      allocs.map((row) => row.invoiceId),
      allocs.map((row) => row.amountMinor),
    ],
  );
  return allocs;
}
