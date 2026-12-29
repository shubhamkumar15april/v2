import { branch, type Branch } from "../services/branches";
import { can } from "../domain/permissions";
import { desk, management, owners } from "../domain/access";
import { limit, queryKeys, choice, day, instant, integer, json, optional, string, type Data } from "../api/input";
import { askApproval, overLimit } from "../services/approvals";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing } from "../domain/problem";
import { etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { id } from "../platform/crypto";
import { idempotent } from "../services/idempotency";
import { member } from "../services/member-records";
import { stopSettledOnlinePayments, waitingOnlinePayment } from "./online-payments";
import { decideRefund, providerRefunds, refundPayment } from "./refunds";
import {
  amountRows,
  recordPayment,
  lockInvoices,
  lockPayableInvoices,
  type Allocation,
  type LedgerInvoice,
} from "../services/payment-ledger";
import { PAYMENT_PROVIDER } from "../services/payment-provider";
import { columnReadySql } from "../services/table-ready";
import { allocatedSql } from "../services/balance-rules";

/** What a receipt may claim: only payments that came from Razorpay itself were confirmed by anyone but the desk. */
const disclaimer = (method: string) =>
  method === PAYMENT_PROVIDER
    ? "Confirmed by Razorpay."
    : "Recorded manually. Not verified by a bank or payment provider.";
type Line = { description: string; quantity: number; unitPriceMinor: number; planVersionId: string | null };

export async function recordInvoice(
  context: Context,
  b: Branch,
  memberId: string,
  today: string,
  dueDate: string,
  lines: Line[],
  membershipId: string | null = null,
  currency = b.currency,
) {
  const a = identify(context);
  const amounts = lines.map((line) => BigInt(line.quantity) * BigInt(line.unitPriceMinor));
  const totalMinor = amounts.reduce((sum, amount) => sum + amount, 0n);
  if (totalMinor > BigInt(Number.MAX_SAFE_INTEGER)) invalid("Invoice total exceeds the supported monetary range.");
  const financialYear = +today.slice(0, 4) - (+today.slice(5, 7) < b.financialYearStartMonth ? 1 : 0);
  const sequence = await context.db.one<{ last_number: number; keepsNames?: boolean }>(
    `
    INSERT INTO forge.invoice_sequences (branch_id,financial_year,last_number) VALUES ($1,$2,1)
    ON CONFLICT (branch_id,financial_year) DO UPDATE SET last_number=invoice_sequences.last_number+1
    RETURNING last_number,${columnReadySql("forge.invoices", "billed_to_name")} AS "keepsNames"
  `,
    [b.id, financialYear],
  );
  if (!sequence) throw new Error("Invoice sequence was not allocated");
  const invoiceId = id("inv");
  const number = `INV-${financialYear}-${String(sequence.last_number).padStart(6, "0")}`;
  // The names it is issued with stay on it (see `issuedAs`); a database still waiting for the columns goes without.
  const names = sequence.keepsNames
    ? {
        columns: ",billed_to_name,issued_by_name,issued_by_address",
        values: `,(SELECT first_name||' '||last_name FROM forge.members WHERE id=$9 AND branch_id=$8),
        (SELECT name FROM forge.branches WHERE id=$8),(SELECT address FROM forge.branches WHERE id=$8)`,
      }
    : { columns: "", values: "" };
  // The invoice and its lines in one trip.
  await context.db.rows(
    `
    WITH invoice AS (
      INSERT INTO forge.invoices (id,branch_id,member_id,membership_id,number,issue_date,due_date,status,total_minor,currency,
        version,created_by,created_at${names.columns})
      VALUES ($1,$8,$9,$10,$11,$12,$13,'open',$14,$15,1,$16,$17${names.values}))
    INSERT INTO forge.invoice_lines (id,invoice_id,description,quantity,unit_price_minor,amount_minor,plan_version_id)
    SELECT item.id,$1,item.description,item.quantity,item.price,item.amount,item.version
    FROM unnest($2::text[],$3::text[],$4::int[],$5::bigint[],$6::bigint[],$7::text[])
      item(id,description,quantity,price,amount,version)
  `,
    [
      invoiceId,
      lines.map(() => id("il")),
      lines.map((line) => line.description),
      lines.map((line) => line.quantity),
      lines.map((line) => line.unitPriceMinor),
      amounts.map(String),
      lines.map((line) => line.planVersionId),
      b.id,
      memberId,
      membershipId,
      number,
      today,
      dueDate,
      totalMinor.toString(),
      currency,
      a.userId,
      new Date(),
    ],
  );
  return { id: invoiceId, number, totalMinor: Number(totalMinor), currency, status: "open" };
}

function checkAllocation(
  invoices: LedgerInvoice[],
  requests: Allocation[],
  memberId: string,
  currency: string,
  available: bigint,
): bigint {
  const byId = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const totals = new Map<string, bigint>();
  let remaining = available;
  for (const request of requests) {
    const invoice = byId.get(request.invoiceId);
    if (!invoice || invoice.memberId !== memberId || invoice.currency !== currency || invoice.status === "void") {
      invalid("Allocation invoice must belong to the same member and currency and be payable.");
    }
    const amount = BigInt(request.amountMinor);
    const batched = amount + (totals.get(invoice.id) ?? 0n);
    remaining -= amount;
    if (remaining < 0n) invalid("Allocation exceeds remaining payment.");
    if (batched > BigInt(invoice.totalMinor) - BigInt(invoice.allocatedMinor))
      invalid("Allocation exceeds invoice outstanding balance.");
    totals.set(invoice.id, batched);
  }
  return remaining;
}

/** Clock skew allowed between the desk device and the server before a receipt counts as future-dated. */
const FUTURE_RECEIPT_TOLERANCE_MS = 5 * 60_000;

async function createPayment(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const memberId = string(input.memberId, "memberId", 64);
  const amountMinor = integer(input.amountMinor, "amountMinor", 1);
  const currency = string(input.currency, "currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) invalid("Invalid currency.");
  const method = choice(input.method, "method", ["cash", "card_manual", "bank_transfer", "upi_manual", "other"]);
  const receivedAt = input.receivedAt ? instant(input.receivedAt, "receivedAt") : null;
  const externalReference = optional(input.externalReference, "externalReference", 128);
  const explicit = amountRows(input.allocations);
  if (receivedAt && new Date(receivedAt).getTime() > Date.now() + FUTURE_RECEIPT_TOLERANCE_MS)
    invalid("receivedAt cannot be in the future.");
  if (currency !== (await branch(context)).currency) invalid("Payment currency must match the branch currency.");
  let paidInvoiceIds: string[] = [];
  const response = await idempotent(context, input, async () => {
    const m = await member(context, memberId, { lock: true });
    if (m.status === "anonymized") conflict("Cannot record payment for an anonymized member.");
    let remaining = BigInt(amountMinor);
    const invoices = explicit.length
      ? await lockInvoices(
          context,
          actor.branchId,
          explicit.map((row) => row.invoiceId),
        )
      : await lockPayableInvoices(context, actor.branchId, memberId, currency);
    const requests = [...explicit];
    if (explicit.length) remaining = checkAllocation(invoices, explicit, memberId, currency, remaining);
    else
      for (const invoice of invoices) {
        if (remaining <= 0n) break;
        if (invoice.status === "void" || invoice.status === "paid") continue;
        const outstanding = BigInt(invoice.totalMinor) - BigInt(invoice.allocatedMinor);
        if (outstanding <= 0n) continue;
        const amount = remaining < outstanding ? remaining : outstanding;
        remaining -= amount;
        requests.push({ invoiceId: invoice.id, amountMinor: Number(amount) });
      }
    const { paymentId, allocations } = await recordPayment(
      context,
      actor,
      { memberId, amountMinor, currency, method, externalReference, receivedAt },
      requests,
    );
    await audit(context, "payment.recorded", "payment", paymentId, { amountMinor, currency });
    const payment = {
      id: paymentId,
      memberId,
      amountMinor,
      netAllocatedMinor: amountMinor - Number(remaining),
      unallocatedMinor: Number(remaining),
      currency,
      method,
    };
    paidInvoiceIds = allocations.map((row) => row.invoiceId);
    return { body: { payment, allocations }, status: 201, location: `/payments/${paymentId}` };
  });
  await stopSettledOnlinePayments(context, paidInvoiceIds);
  return response;
}

const invoiceList = `i.id,i.number,i.member_id AS "memberId",m.member_code AS "memberCode",
  m.first_name||' '||m.last_name AS "memberName",i.issue_date AS "issueDate",i.due_date AS "dueDate",
  i.status,i.total_minor::float8 AS "totalMinor",a.net::float8 AS "allocatedMinor",
  CASE WHEN i.status='void' THEN 0 ELSE (i.total_minor-a.net)::float8 END AS "outstandingMinor",i.currency,i.version`;
/** What the printed invoice says: the names and address it was issued with, or today's where they were not kept. */
const issuedAs = `json_build_object(
    'memberName',coalesce(to_jsonb(i)->>'billed_to_name',m.first_name||' '||m.last_name),
    'branchName',coalesce(to_jsonb(i)->>'issued_by_name',b.name),
    'branchAddress',CASE WHEN to_jsonb(i)->>'issued_by_name' IS NULL THEN to_jsonb(b)->>'address'
      ELSE to_jsonb(i)->>'issued_by_address' END) AS "issuedAs"`;
const invoiceTotals = `CROSS JOIN LATERAL (SELECT ${allocatedSql()} AS net) a`;
const paymentList = `p.id,p.member_id AS "memberId",m.member_code AS "memberCode",
  m.first_name||' '||m.last_name AS "memberName",p.amount_minor::float8 AS "amountMinor",
  a.net::float8 AS "netAllocatedMinor",r.net::float8 AS "refundedMinor",(p.amount_minor-a.net-r.net)::float8 AS "unallocatedMinor",
  p.currency,p.method,p.received_at AS "receivedAt",p.external_reference AS "externalReference"`;
const paymentTotals = `CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE payment_id=p.id) a
  CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.refunds WHERE payment_id=p.id) r`;

/** Payments applied to one invoice, oldest first: each payment's net allocation (refunds and reallocations deducted). */
export const invoicePaymentsSql = `
  SELECT p.id AS "paymentId",p.received_at AS "receivedAt",p.method,p.external_reference AS "externalReference",
    sum(pa.amount_minor)::float8 AS "allocatedMinor"
  FROM forge.payment_allocations pa JOIN forge.payments p ON p.id=pa.payment_id AND p.branch_id=pa.branch_id
  WHERE pa.branch_id=$1 AND pa.invoice_id=$2
  GROUP BY p.id,p.received_at,p.method,p.external_reference
  ORDER BY p.received_at,p.id`;

/**
 * The WF-22 discount of the membership the invoice sold, from its created/renewed event (the invoice line already
 * carries the discounted price). The event key is `<membership>:<type>:<start date>`, so the unique key index finds it.
 */
export const invoiceDiscountSql = `
  SELECT coalesce((e.payload->>'listPriceMinor')::float8,0) AS "listPriceMinor",(e.payload->>'discountMinor')::float8 AS "discountMinor",
    e.payload->>'discountReason' AS reason
  FROM forge.invoices i
  JOIN forge.memberships s ON s.id=i.membership_id AND s.branch_id=i.branch_id
  JOIN forge.membership_events e
    ON e.event_key IN (s.id||':created:'||s.start_date::text, s.id||':renewed:'||s.start_date::text)
  WHERE i.branch_id=$1 AND i.id=$2 AND coalesce((e.payload->>'discountMinor')::bigint,0) > 0
  ORDER BY e.created_at LIMIT 1`;

async function voidable(context: Context, invoiceId: string, check?: (version: number) => void) {
  const [invoice] = await lockInvoices(context, identify(context).branchId, [invoiceId]);
  if (!invoice) missing("Invoice not found.");
  check?.(invoice.version);
  if (BigInt(invoice.allocatedMinor))
    conflict("Cannot void an invoice with net allocations.", "invoice-has-allocations");
  if (invoice.status === "void") conflict("Invoice is already void.");
  return invoice;
}

async function writeVoid(context: Context, invoice: LedgerInvoice, reason: string) {
  await context.db.rows(
    "UPDATE forge.invoices SET status='void',void_reason=$2,voided_by=$3,voided_at=now(),version=version+1 WHERE id=$1",
    [invoice.id, reason, identify(context).userId],
  );
  await audit(context, "invoice.voided", "invoice", invoice.id, { number: invoice.number });
  return { id: invoice.id, number: invoice.number, status: "void", voidReason: reason };
}

/** An approved request to void an invoice (features/approvals.ts). Everything about it is checked again. */
export async function voidApproved(context: Context, { invoiceId, reason }: Data) {
  await writeVoid(context, await voidable(context, String(invoiceId)), String(reason));
  return () => stopSettledOnlinePayments(context, [String(invoiceId)]);
}

export const billingRoutes: Route[] = [
  {
    method: "GET",
    path: "/invoices",
    access: desk,
    async handler(context) {
      queryKeys(context, ["status", "memberId", "q", "from", "to", "cursor", "limit"]);
      const a = identify(context);
      const status = context.query.get("status")?.trim() || null;
      const memberId = context.query.get("memberId")?.trim() || null;
      const q = ilikePattern(context.query.get("q"));
      const fromParam = context.query.get("from")?.trim() || null;
      const toParam = context.query.get("to")?.trim() || null;
      const fromDay = fromParam ? day(fromParam, "from") : null;
      const toDay = toParam ? day(toParam, "to") : null;
      const pageSize = limit(context);
      const filter = JSON.stringify(["invoices", status, memberId, q, fromDay, toDay]);
      const cursor = decodeKeysetCursor<{ issueDate: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ issueDate: string; id: string }>(
        `
      SELECT ${invoiceList}
      FROM forge.invoices i
      LEFT JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
      ${invoiceTotals}
      WHERE i.branch_id=$1
        AND ($2::text IS NULL OR ($2='outstanding' AND i.status<>'void' AND i.total_minor>a.net) OR ($2<>'outstanding' AND i.status=$2))
        AND ($3::text IS NULL OR i.member_id=$3)
        AND ($4::text IS NULL OR i.number ILIKE $4 OR coalesce(m.search_text,'') ILIKE $4)
        AND ($5::date IS NULL OR i.issue_date >= $5) AND ($6::date IS NULL OR i.issue_date <= $6)
        AND ($7::date IS NULL OR (i.issue_date, i.id) < ($7::date, $8::text))
      ORDER BY i.issue_date DESC,i.id DESC LIMIT $9
    `,
        [a.branchId, status, memberId, q, fromDay, toDay, cursor?.issueDate ?? null, cursor?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ issueDate: row.issueDate, id: row.id }));
    },
  },
  {
    method: "GET",
    path: "/invoices/{id}",
    access: "session",
    async handler(context) {
      const a = identify(context);
      const ownOnly = !can(a, "payments.read");
      if (ownOnly && a.role !== "member") forbidden("Trainers cannot access invoices.");
      const invoice = await context.db.one<{ id: string; version: number }>(
        `
      SELECT ${invoiceList},i.void_reason AS "voidReason",${issuedAs}
      FROM forge.invoices i JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id ${invoiceTotals}
      WHERE i.branch_id=$1 AND i.id=$2 AND (NOT $3::bool OR i.member_id=$4)
    `,
        [a.branchId, context.params.id, ownOnly, a.memberId],
      );
      if (!invoice) missing("Invoice not found.");
      const lines = await context.db.rows(
        `
      SELECT id,invoice_id AS "invoiceId",description,quantity,unit_price_minor::float8 AS "unitPriceMinor",
        amount_minor::float8 AS "amountMinor",plan_version_id AS "planVersionId" FROM forge.invoice_lines WHERE invoice_id=$1 ORDER BY id
    `,
        [invoice.id],
      );
      const payments = await context.db.rows(invoicePaymentsSql, [a.branchId, invoice.id]);
      const discount = await context.db.one(invoiceDiscountSql, [a.branchId, invoice.id]);
      // The desk picks up a payment link somebody is still paying; members only see payments.
      const onlinePayment = ownOnly ? null : await waitingOnlinePayment(context, invoice.id);
      etag(context, invoice.version);
      return { ...invoice, lines, discount: discount ?? null, payments, onlinePayment };
    },
  },
  {
    method: "POST",
    path: "/invoices/{id}/void",
    access: management,
    async handler(context) {
      const actor = identify(context);
      const reason = string((await json(context)).reason, "reason", 300);
      const { approval, voided } = await context.db.transaction(async () => {
        const invoice = await voidable(context, context.params.id ?? "", (version) => matchVersion(context, version));
        const amountMinor = Number(invoice.totalMinor);
        if (await overLimit(context, "void", amountMinor, invoice.currency)) {
          const approval = await askApproval(context, {
            kind: "void",
            branchId: actor.branchId,
            subjectId: invoice.id,
            about: `Invoice ${invoice.number}`,
            reason,
            amountMinor,
            currency: invoice.currency,
            payload: { invoiceId: invoice.id, reason },
          });
          return { approval, voided: null };
        }
        return { approval: null, voided: await writeVoid(context, invoice, reason) };
      });
      if (approval) return context.respond({ approval }, 202);
      await stopSettledOnlinePayments(context, [voided.id]);
      return voided;
    },
  },
  {
    method: "GET",
    path: "/payments",
    access: desk,
    async handler(context) {
      queryKeys(context, ["memberId", "q", "from", "to", "cursor", "limit"]);
      const b = await branch(context);
      const memberId = context.query.get("memberId")?.trim() || null;
      const q = ilikePattern(context.query.get("q"));
      const fromParam = context.query.get("from")?.trim() || null;
      const toParam = context.query.get("to")?.trim() || null;
      const fromDay = fromParam ? day(fromParam, "from") : null;
      const toDay = toParam ? day(toParam, "to") : null;
      const pageSize = limit(context);
      const filter = JSON.stringify(["payments", memberId, q, fromDay, toDay]);
      const cursor = decodeKeysetCursor<{ receivedAt: string; id: string; method: string }>(context, filter);
      const rows = await context.db.rows<{ receivedAt: string; id: string; method: string }>(
        `
      SELECT ${paymentList}
      FROM forge.payments p
      LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
      ${paymentTotals}
      WHERE p.branch_id=$1 AND ($2::text IS NULL OR p.member_id=$2)
        AND ($3::text IS NULL OR p.id ILIKE $3 OR coalesce(p.external_reference,'') ILIKE $3 OR coalesce(m.search_text,'') ILIKE $3)
        AND ($4::date IS NULL OR (p.received_at AT TIME ZONE $6)::date >= $4)
        AND ($5::date IS NULL OR (p.received_at AT TIME ZONE $6)::date <= $5)
        AND ($7::timestamptz IS NULL OR (p.received_at, p.id) < ($7::timestamptz, $8::text))
      ORDER BY p.received_at DESC,p.id DESC LIMIT $9
    `,
        [b.id, memberId, q, fromDay, toDay, b.timeZone, cursor?.receivedAt ?? null, cursor?.id ?? null, pageSize + 1],
      );
      const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        receivedAt: row.receivedAt,
        id: row.id,
      }));
      return {
        items: page.items.map((row) => ({ ...row, disclaimer: disclaimer(row.method) })),
        nextCursor: page.nextCursor,
      };
    },
  },
  { method: "POST", path: "/payments", access: desk, handler: createPayment },
  {
    method: "GET",
    path: "/payments/{id}",
    access: desk,
    async handler(context) {
      const payment = await context.db.one<{ id: string; method: string; externalReference: string | null }>(
        `
      SELECT ${paymentList} FROM forge.payments p LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id ${paymentTotals} WHERE p.id=$1 AND p.branch_id=$2
    `,
        [context.params.id, identify(context).branchId],
      );
      if (!payment) missing("Payment not found.");
      const allocations = await context.db.rows(
        `
      SELECT id,invoice_id AS "invoiceId",amount_minor::float8 AS "amountMinor",refund_id AS "refundId",reason
      FROM forge.payment_allocations WHERE payment_id=$1 ORDER BY created_at,id
    `,
        [payment.id],
      );
      const refunds = await context.db.rows(
        `
      SELECT id,amount_minor::float8 AS "amountMinor",reason,created_at AS "createdAt" FROM forge.refunds WHERE payment_id=$1 ORDER BY created_at,id
    `,
        [payment.id],
      );
      return {
        ...payment,
        allocations,
        refunds,
        disclaimer: disclaimer(payment.method),
        ...(await providerRefunds(context, payment)),
      };
    },
  },
  { method: "POST", path: "/payments/{id}/refunds", access: owners, handler: refundPayment },
  { method: "POST", path: "/refund-requests/{id}/decision", access: owners, handler: decideRefund },
];
