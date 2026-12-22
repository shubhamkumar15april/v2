import { branch, type Branch } from "./branches";
import { desk, management, owners } from "../domain/access";
import { limit, queryKeys, choice, day, instant, integer, json, object, optional, string } from "../api/input";
import { addDays, gymDay } from "../domain/dates";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { member } from "./members";
import { verifyOwnerStepUp, withoutStepUpSecrets } from "./identity/mfa";

const disclaimer = "Recorded manually. Not verified by a bank or payment provider.";
type Line = { description: string; quantity: number; unitPriceMinor: number; planVersionId: string | null };
type Allocation = { invoiceId: string; amountMinor: number };
type Invoice = {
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
type Payment = { id: string; memberId: string; amountMinor: string; currency: string };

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
  const sequence = await context.db.one<{ last_number: number }>(
    `
    INSERT INTO forge.invoice_sequences (branch_id,financial_year,last_number) VALUES ($1,$2,1)
    ON CONFLICT (branch_id,financial_year) DO UPDATE SET last_number=invoice_sequences.last_number+1 RETURNING last_number
  `,
    [b.id, financialYear],
  );
  if (!sequence) throw new Error("Invoice sequence was not allocated");
  const invoiceId = id("inv");
  const number = `INV-${financialYear}-${String(sequence.last_number).padStart(6, "0")}`;
  await insert(context.db, "invoices", {
    id: invoiceId,
    branch_id: b.id,
    member_id: memberId,
    membership_id: membershipId,
    number,
    issue_date: today,
    due_date: dueDate,
    status: "open",
    total_minor: totalMinor.toString(),
    currency,
    version: 1,
    created_by: a.userId,
    created_at: new Date(),
  });
  await context.db.rows(
    `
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
    ],
  );
  return { id: invoiceId, number, totalMinor: Number(totalMinor), currency, status: "open" };
}

async function createInvoice(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const memberId = string(input.memberId, "memberId", 64);
  const today = gymDay(b.timeZone);
  const due = input.dueDate ? day(input.dueDate, "dueDate") : addDays(today, 7);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100)
    invalid("Invoice requires at least one valid line item.");
  const lines = input.lines.map((raw) => {
    const line = object(raw);
    return {
      description: string(line.description, "description", 300),
      quantity: integer(line.quantity, "quantity", 1, 2_147_483_647),
      unitPriceMinor: integer(line.unitPriceMinor, "unitPriceMinor"),
      planVersionId: optional(line.planVersionId, "planVersionId", 64),
    };
  });
  const saveInvoice = async () => {
    const m = await member(context, memberId, { lock: true });
    if (m.status === "anonymized") conflict("Cannot invoice an anonymized member.");
    const planIds = [...new Set(lines.flatMap((line) => (line.planVersionId ? [line.planVersionId] : [])))];
    if (
      planIds.length &&
      (
        await context.db.rows(
          `
      SELECT v.id FROM forge.plan_versions v JOIN forge.plans p ON p.id=v.plan_id WHERE p.branch_id=$1 AND v.id=ANY($2::text[])
    `,
          [b.id, planIds],
        )
      ).length !== planIds.length
    )
      invalid("Invoice line plan version is outside this branch.");
    const inv = await recordInvoice(context, b, memberId, today, due, lines);
    await audit(context, "invoice.created", "invoice", inv.id, { number: inv.number });
    return { status: 201, location: `/invoices/${inv.id}`, body: inv };
  };
  if (context.request.headers.get("Idempotency-Key")?.trim()) {
    return idempotent(context, input, saveInvoice);
  }
  const res = await context.db.transaction(saveInvoice);
  return created(context, res.location, res.body);
}

function amountRows(raw: unknown, required = false): Allocation[] {
  if (raw == null && !required) return [];
  if (!Array.isArray(raw) || raw.length > 100 || (required && !raw.length))
    invalid("At least one positive allocation is required.");
  return raw.map((value) => {
    const row = object(value);
    return {
      invoiceId: string(row.invoiceId, "invoiceId", 64),
      amountMinor: integer(row.amountMinor, "amountMinor", 1),
    };
  });
}

async function lockInvoices(context: Context, ids: string[]): Promise<Invoice[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const branchId = identify(context).branchId;
  await context.db.rows(
    `
    SELECT id FROM forge.invoices WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE
  `,
    [branchId, unique],
  );
  const rows = await context.db.rows<Invoice>(
    `
    SELECT i.id,i.number,i.member_id AS "memberId",i.currency,i.status,i.version,i.due_date AS "dueDate",i.total_minor AS "totalMinor",
      coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0) AS "allocatedMinor"
    FROM forge.invoices i WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY i.due_date,i.id
  `,
    [branchId, unique],
  );
  if (rows.length !== unique.length) missing("Invoice not found.");
  return rows;
}

async function lockPayment(context: Context): Promise<Payment> {
  const branchId = identify(context).branchId;
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `payment:${branchId}:${context.params.id}`,
  ]);
  const payment = await context.db.one<Payment>(
    `
    SELECT id,member_id AS "memberId",amount_minor AS "amountMinor",currency FROM forge.payments WHERE id=$1 AND branch_id=$2
  `,
    [context.params.id, branchId],
  );
  if (!payment) missing("Payment not found.");
  return payment;
}

async function ledgers(context: Context, paymentId: string) {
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

async function insertAllocations(
  context: Context,
  paymentId: string,
  requests: Allocation[],
  refund?: { id: string; reason: string },
) {
  const actor = identify(context);
  const allocs = requests.map((item) => ({
    ...item,
    amountMinor: refund ? -item.amountMinor : item.amountMinor,
    id: id("al"),
  }));
  if (!allocs.length) return allocs;
  await context.db.rows(
    `
    INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,refund_id,reason,created_by,created_at)
    SELECT a.id,$1,$2,a.invoice_id,a.amount_minor,$3,$4,$5,now()
    FROM unnest($6::text[],$7::text[],$8::bigint[]) a(id,invoice_id,amount_minor)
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
  await context.db.rows(
    `
    UPDATE forge.invoices i SET status=CASE WHEN totals.net<=0 THEN 'open'
      WHEN totals.net>=i.total_minor THEN 'paid' ELSE 'partially_paid' END
    FROM (SELECT invoice_id,sum(amount_minor) AS net FROM forge.payment_allocations
      WHERE invoice_id=ANY($1::text[]) GROUP BY invoice_id) totals
    WHERE i.id=totals.invoice_id AND i.branch_id=$2 AND i.status<>'void'
  `,
    [allocs.map((row) => row.invoiceId), actor.branchId],
  );
  return allocs;
}

function checkAllocation(
  invoices: Invoice[],
  requests: Allocation[],
  memberId: string,
  currency: string,
  available: bigint,
  initial: boolean,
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
    if (remaining < 0n) {
      if (initial) invalid("Allocation exceeds remaining payment.");
      conflict("Requested allocation exceeds unallocated payment credit.", "insufficient-unallocated");
    }
    if (batched > BigInt(invoice.totalMinor) - BigInt(invoice.allocatedMinor)) {
      if (initial) invalid("Allocation exceeds invoice outstanding balance.");
      conflict("Allocation exceeds invoice outstanding balance.", "over-allocation");
    }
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
  const receivedAt = input.receivedAt ? instant(input.receivedAt, "receivedAt") : new Date();
  const externalReference = optional(input.externalReference, "externalReference", 128);
  const explicit = amountRows(input.allocations);
  if (new Date(receivedAt).getTime() > Date.now() + FUTURE_RECEIPT_TOLERANCE_MS)
    invalid("receivedAt cannot be in the future.");
  if (currency !== (await branch(context)).currency) invalid("Payment currency must match the branch currency.");
  return idempotent(context, input, async () => {
    const m = await member(context, memberId, { lock: true });
    if (m.status === "anonymized") conflict("Cannot record payment for an anonymized member.");
    const paymentId = id("pay");
    let remaining = BigInt(amountMinor);
    const candidates = explicit.length
      ? explicit.map((row) => row.invoiceId)
      : (
          await context.db.rows<{ id: string }>(
            `
      SELECT id FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND currency=$3 AND status NOT IN ('void','paid')
    `,
            [actor.branchId, memberId, currency],
          )
        ).map((row) => row.id);
    const invoices = await lockInvoices(context, candidates);
    const requests = [...explicit];
    if (explicit.length) remaining = checkAllocation(invoices, explicit, memberId, currency, remaining, true);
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
    await insert(context.db, "payments", {
      id: paymentId,
      branch_id: actor.branchId,
      member_id: memberId,
      amount_minor: amountMinor,
      currency,
      method,
      received_at: receivedAt,
      external_reference: externalReference,
      recorded_by: actor.userId,
      created_at: new Date(),
    });
    const allocations = await insertAllocations(context, paymentId, requests);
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
    return { body: { payment, allocations }, status: 201, location: `/payments/${paymentId}` };
  });
}

async function allocatePayment(context: Context) {
  const input = await json(context);
  const requests = amountRows(input.allocations, true);
  return idempotent(context, input, async () => {
    const payment = await lockPayment(context);
    const invoices = await lockInvoices(
      context,
      requests.map((row) => row.invoiceId),
    );
    const ledger = await ledgers(context, payment.id);
    const available = BigInt(payment.amountMinor) - ledger.allocated - ledger.refunded;
    const remaining = checkAllocation(invoices, requests, payment.memberId, payment.currency, available, false);
    await insertAllocations(context, payment.id, requests);
    return { body: { paymentId: payment.id, unallocatedMinor: Number(remaining) }, status: 200 };
  });
}

async function refundPayment(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const amountMinor = integer(input.amountMinor, "amountMinor", 1);
  const reason = string(input.reason, "reason", 300);
  const deallocations = amountRows(input.deallocations);
  // Money leaves the business: the Owner re-authenticates (password, plus MFA when enrolled).
  await verifyOwnerStepUp(context, input, "payment.refund");
  return idempotent(context, withoutStepUpSecrets(input), async () => {
    const payment = await lockPayment(context);
    await lockInvoices(
      context,
      deallocations.map((row) => row.invoiceId),
    );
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
    const refund = { id: id("ref"), paymentId: payment.id, amountMinor, reason };
    await insert(context.db, "refunds", {
      id: refund.id,
      branch_id: a.branchId,
      payment_id: payment.id,
      amount_minor: amountMinor,
      reason,
      approved_by: a.userId,
      created_by: a.userId,
      created_at: new Date(),
    });
    const negativeAllocations = await insertAllocations(context, payment.id, deallocations, refund);
    await audit(context, "payment.refunded", "refund", refund.id, { paymentId: payment.id, amountMinor });
    return {
      status: 201,
      location: `/payments/${payment.id}`,
      body: {
        refund,
        negativeAllocations,
        remainingRefundableMinor: Number(original - refunded - refundAmount),
        unallocatedMinor: Number(credit + deallocated - refundAmount),
      },
    };
  });
}

const invoiceList = `i.id,i.number,i.member_id AS "memberId",m.member_code AS "memberCode",
  m.first_name||' '||m.last_name AS "memberName",i.issue_date AS "issueDate",i.due_date AS "dueDate",
  i.status,i.total_minor::float8 AS "totalMinor",a.net::float8 AS "allocatedMinor",
  CASE WHEN i.status='void' THEN 0 ELSE (i.total_minor-a.net)::float8 END AS "outstandingMinor",i.currency,i.version`;
const invoiceTotals = `CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE invoice_id=i.id) a`;
const paymentList = `p.id,p.member_id AS "memberId",m.member_code AS "memberCode",
  m.first_name||' '||m.last_name AS "memberName",p.amount_minor::float8 AS "amountMinor",
  a.net::float8 AS "netAllocatedMinor",r.net::float8 AS "refundedMinor",(p.amount_minor-a.net-r.net)::float8 AS "unallocatedMinor",
  p.currency,p.method,p.received_at AS "receivedAt",p.external_reference AS "externalReference"`;
const paymentTotals = `CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE payment_id=p.id) a
  CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.refunds WHERE payment_id=p.id) r`;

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
  { method: "POST", path: "/invoices", access: desk, handler: createInvoice },
  {
    method: "GET",
    path: "/invoices/{id}",
    access: "session",
    async handler(context) {
      const a = identify(context);
      if (a.role === "trainer") forbidden("Trainers cannot access invoices.");
      const invoice = await context.db.one<{ id: string; version: number }>(
        `
      SELECT ${invoiceList},i.void_reason AS "voidReason"
      FROM forge.invoices i LEFT JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id ${invoiceTotals}
      WHERE i.branch_id=$1 AND i.id=$2 AND (NOT $3::bool OR i.member_id=$4)
    `,
        [a.branchId, context.params.id, a.role === "member", a.memberId],
      );
      if (!invoice) missing("Invoice not found.");
      const lines = await context.db.rows(
        `
      SELECT id,invoice_id AS "invoiceId",description,quantity,unit_price_minor::float8 AS "unitPriceMinor",
        amount_minor::float8 AS "amountMinor",plan_version_id AS "planVersionId" FROM forge.invoice_lines WHERE invoice_id=$1 ORDER BY id
    `,
        [invoice.id],
      );
      etag(context, invoice.version);
      return { ...invoice, lines };
    },
  },
  {
    method: "POST",
    path: "/invoices/{id}/void",
    access: management,
    async handler(context) {
      const actor = identify(context);
      const reason = string((await json(context)).reason, "reason", 300);
      return context.db.transaction(async () => {
        const [invoice] = await lockInvoices(context, [context.params.id ?? ""]);
        if (invoice) matchVersion(context, invoice.version);
        if (!invoice) missing("Invoice not found.");
        if (BigInt(invoice.allocatedMinor))
          conflict("Cannot void an invoice with net allocations.", "invoice-has-allocations");
        if (invoice.status === "void") conflict("Invoice is already void.");
        await context.db.rows(
          "UPDATE forge.invoices SET status='void',void_reason=$2,voided_by=$3,voided_at=now(),version=version+1 WHERE id=$1",
          [invoice.id, reason, actor.userId],
        );
        await audit(context, "invoice.voided", "invoice", invoice.id, { number: invoice.number });
        return { id: invoice.id, number: invoice.number, status: "void", voidReason: reason };
      });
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
      const cursor = decodeKeysetCursor<{ receivedAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ receivedAt: string; id: string }>(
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
      return { items: page.items.map((row) => ({ ...row, disclaimer })), nextCursor: page.nextCursor };
    },
  },
  { method: "POST", path: "/payments", access: desk, handler: createPayment },
  {
    method: "GET",
    path: "/payments/{id}",
    access: desk,
    async handler(context) {
      const payment = await context.db.one<{ id: string }>(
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
      return { ...payment, allocations, refunds, disclaimer };
    },
  },
  { method: "POST", path: "/payments/{id}/allocate", access: desk, handler: allocatePayment },
  { method: "POST", path: "/payments/{id}/refunds", access: owners, handler: refundPayment },
];
