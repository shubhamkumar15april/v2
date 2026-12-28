// Online payments through Razorpay. Three ways in, one settlement:
//   - the desk presses Pay now (POST /invoices/{id}/online-payment): Forge asks Razorpay for a payment link, shows it as
//     a QR code, and the same operation reads its state until it is paid. A member does the same in the portal, for
//     their own invoices only and always for everything that is still due;
//   - Razorpay calls POST /webhooks/payments/{branchId}, also when nobody is looking at the screen any more.
//   - the five-minute job asks Razorpay about links that are still open (checkOpenPayments), so money is recorded even
//     when the webhook never came and the payment screen was closed.
// All record the money with settleCapture(), so a payment enters the ledger once whichever arrives first.
import { payers } from "../domain/access";
import { identify, type Context, type Route } from "../api/context";
import { integer, json, optional, readBoundedText, string } from "../api/input";
import { conflict, forbidden, invalid, missing, Problem } from "../domain/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { decryptProviderSecret, RAZORPAY_SIGNATURE_HEADER, verifyRazorpaySignature } from "../platform/provider-crypto";
import {
  cancelPaymentLink,
  createPaymentLink,
  findPaymentLink,
  getPaymentLink,
  isTestKey,
  RazorpayRefusal,
  readRefund,
  type CapturedPayment,
  type PaymentLink,
  type ProviderRefund,
  type RazorpayKeys,
} from "../platform/razorpay";
import { audit } from "../services/audit";
import { PAYMENT_PROVIDER, paymentKeys } from "../services/payment-provider";
import { throttle } from "./identity/credentials";
import { refundRequestsReady, settleRefund } from "./refunds";

/** How long a payer has. After that the desk presses Pay now again. */
const LINK_LIFETIME_MS = 24 * 3_600_000;
/** A link about to expire is replaced rather than shown. */
const LINK_MIN_REMAINING_MS = 5 * 60_000;
/** Razorpay's smallest charge (₹1). */
const MIN_AMOUNT_MINOR = 100;
const TOO_SMALL = "An online payment must be at least 1.00.";
/** However often the screens ask, Razorpay is asked about one link at most this often. */
const CHECK_INTERVAL_SECONDS = 3;
/** The five-minute job's share per branch; the rest waits for the next run. */
const CHECKS_PER_RUN = 20;
/**
 * Which open requests the job asks about: every run for the first hour, when people pay, then once an hour. A link lives
 * for a day; one Razorpay still cannot tell about three days after its end is left alone.
 */
const CHECK_DUE = `(r.last_checked_at IS NULL OR r.last_checked_at <= now() -
  CASE WHEN r.created_at > now() - interval '1 hour' THEN interval '4 minutes' ELSE interval '1 hour' END)
  AND r.created_at <= now() - interval '1 minute' AND r.expires_at > now() - interval '3 days'`;

/** Razorpay events that mean money was captured; anything else is recorded as unmatched. */
const CAPTURE_EVENTS = new Set(["payment.captured", "order.paid", "payment_link.paid"]);

function entity(value: unknown, key: string): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const wrapper = (value as Record<string, unknown>)[key];
  if (!wrapper || typeof wrapper !== "object" || Array.isArray(wrapper)) return null;
  const inner = (wrapper as Record<string, unknown>).entity;
  return inner && typeof inner === "object" && !Array.isArray(inner) ? (inner as Record<string, unknown>) : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

/** Razorpay sends `notes` as an object, or as [] when empty. */
function notesOf(value: Record<string, unknown> | null): Record<string, unknown> {
  const notes = value?.notes;
  return notes && typeof notes === "object" && !Array.isArray(notes) ? (notes as Record<string, unknown>) : {};
}

export interface RazorpayWebhook {
  event: string;
  externalEventId: string;
  paymentReference: string | null;
  paymentStatus: string | null;
  amountMinor: number | null;
  currency: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  /** The Forge payment request behind a link Forge made. */
  requestId: string | null;
  /** Set on refund.* events; requestId is the Forge refund request, null for a refund made at Razorpay itself. */
  refund: (ProviderRefund & { requestId: string | null }) | null;
}

/**
 * Reads a Razorpay webhook body (`{event, payload:{payment|order|payment_link:{entity}}}`). The event id is derived
 * from the signed body (event + entity id), never from the unsigned `X-Razorpay-Event-Id` header.
 * Invoice reference: notes.forge_invoice_id, then notes.forge_invoice_number, order.receipt, payment_link.reference_id.
 * A refund event is about the refund, not the payment it also carries: one payment can have several refunds, and each
 * must be read once and be found again by its own id.
 */
export function parseRazorpayWebhook(parsed: Record<string, unknown>): RazorpayWebhook {
  const event = string(parsed.event, "event", 64);
  const payment = entity(parsed.payload, "payment");
  const order = entity(parsed.payload, "order");
  const link = entity(parsed.payload, "payment_link");
  const paymentReference = text(payment?.id, 64);
  const refund = event.startsWith("refund.") ? readRefund(entity(parsed.payload, "refund")) : null;
  const entityId = refund?.id ?? paymentReference ?? text(order?.id, 64) ?? text(link?.id, 64);
  if (!entityId) invalid("Webhook payload has no payment, order or payment link entity.");
  const amount = refund ? refund.amountMinor : payment?.amount;
  const rawCurrency = text(payment?.currency, 3)?.toUpperCase() ?? null;
  const notes = { ...notesOf(order), ...notesOf(link), ...notesOf(payment) };
  return {
    event,
    externalEventId: `${event}:${entityId}`,
    paymentReference,
    paymentStatus: text(payment?.status, 32),
    amountMinor: typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0 ? amount : null,
    currency: rawCurrency && /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : null,
    invoiceId: text(notes.forge_invoice_id, 64),
    invoiceNumber: text(notes.forge_invoice_number, 64) ?? text(order?.receipt, 64) ?? text(link?.reference_id, 64),
    requestId: [text(link?.reference_id, 64), text(order?.receipt, 64)].find((ref) => ref?.startsWith("opr_")) ?? null,
    refund,
  };
}

interface Capture {
  invoiceId: string | null;
  invoiceNumber: string | null;
  paymentReference: string;
  amountMinor: number;
  currency: string;
  recordedBy: string;
}

interface Settlement {
  status: "matched" | "unmatched" | "duplicate";
  paymentId: string | null;
  invoiceId: string | null;
}

/**
 * Records money Razorpay captured, once per Razorpay payment id. Runs in the caller's transaction. "unmatched" means the
 * money fits no open invoice (already paid, void, another currency): nothing is written and an owner has to look.
 */
async function settleCapture(context: Context, branchId: string, capture: Capture): Promise<Settlement> {
  // One payment produces several events, and the screen may ask at the same moment: take them one after another.
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `gateway-payment:${branchId}:${capture.paymentReference}`,
  ]);
  // The member before the invoice, as the desk does: saving the payment touches the member too, and the other order
  // could leave the desk and this waiting for each other.
  await context.db.rows(
    `SELECT m.id FROM forge.members m WHERE m.branch_id=$1 AND m.id=(SELECT member_id FROM forge.invoices
       WHERE branch_id=$1 AND (($2<>'' AND id=$2) OR ($2='' AND number=$3))) FOR KEY SHARE`,
    [branchId, capture.invoiceId ?? "", capture.invoiceNumber ?? ""],
  );
  const locked = await context.db.one<{ id: string }>(
    `SELECT id FROM forge.invoices
     WHERE branch_id=$1 AND (($2<>'' AND id=$2) OR ($2='' AND number=$3)) FOR UPDATE`,
    [branchId, capture.invoiceId ?? "", capture.invoiceNumber ?? ""],
  );
  const recorded = await context.db.one<{ id: string }>(
    "SELECT id FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=$3",
    [branchId, PAYMENT_PROVIDER, capture.paymentReference],
  );
  if (recorded) return { status: "duplicate", paymentId: recorded.id, invoiceId: locked?.id ?? null };
  if (!locked) return { status: "unmatched", paymentId: null, invoiceId: null };

  // Read after the lock, so a payment the desk recorded a moment ago is counted.
  const inv = await context.db.one<{
    member_id: string;
    total_minor: string;
    allocated_minor: string;
    currency: string;
    status: string;
  }>(
    `SELECT i.member_id, i.total_minor, i.currency, i.status,
       coalesce((SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.invoice_id=i.id), 0) AS allocated_minor
     FROM forge.invoices i WHERE i.branch_id=$1 AND i.id=$2`,
    [branchId, locked.id],
  );
  const remainingDue = inv ? BigInt(inv.total_minor) - BigInt(inv.allocated_minor) : 0n;
  if (
    !inv ||
    (inv.status !== "open" && inv.status !== "partially_paid") ||
    capture.currency !== inv.currency ||
    remainingDue <= 0n
  ) {
    return { status: "unmatched", paymentId: null, invoiceId: null };
  }
  const payAmt = BigInt(capture.amountMinor);
  const allocAmt = payAmt <= remainingDue ? payAmt : remainingDue;
  const paymentId = id("pay");
  await insert(context.db, "payments", {
    id: paymentId,
    branch_id: branchId,
    member_id: inv.member_id,
    amount_minor: capture.amountMinor,
    currency: inv.currency,
    method: PAYMENT_PROVIDER,
    received_at: new Date(),
    external_reference: capture.paymentReference,
    recorded_by: capture.recordedBy,
    created_at: new Date(),
  });
  await insert(context.db, "payment_allocations", {
    id: id("al"),
    branch_id: branchId,
    payment_id: paymentId,
    invoice_id: locked.id,
    amount_minor: allocAmt.toString(),
    refund_id: null,
    reason: null,
    created_by: capture.recordedBy,
    created_at: new Date(),
  });
  const nextStatus = allocAmt >= remainingDue ? "paid" : "partially_paid";
  await context.db.rows("UPDATE forge.invoices SET status=$2 WHERE id=$1", [locked.id, nextStatus]);
  // An event about this payment that named no invoice (payment.captured of a link) may have come first. It is settled
  // now, so it must not stay on the owner's list of payments to look at.
  await context.db.rows(
    `UPDATE forge.payment_webhook_events
     SET reconciliation_status='duplicate', payment_id=$3, invoice_id=coalesce(invoice_id,$4)
     WHERE branch_id=$1 AND provider=$2 AND external_event_id=ANY($5::text[]) AND reconciliation_status='unmatched'`,
    [
      branchId,
      PAYMENT_PROVIDER,
      paymentId,
      locked.id,
      [...CAPTURE_EVENTS].map((event) => `${event}:${capture.paymentReference}`),
    ],
  );
  return { status: "matched", paymentId, invoiceId: locked.id };
}

/** Closes the payment request a capture belongs to; a cancelled or expired one that was paid after all is corrected. */
async function finishRequest(context: Context, branchId: string, requestId: string, paid: string, result: Settlement) {
  await context.db.rows(
    `UPDATE forge.payment_requests
     SET status=$3, provider_payment_id=$4, payment_id=$5, last_error=NULL, updated_at=now()
     WHERE branch_id=$1 AND id=$2 AND status<>'paid'`,
    [branchId, requestId, result.status === "unmatched" ? "review" : "paid", paid, result.paymentId],
  );
}

/** A refund Forge asked for is recorded. One made at Razorpay itself cannot say which invoice it is for: an owner looks. */
async function settleRefundEvent(
  context: Context,
  branchId: string,
  refund: NonNullable<RazorpayWebhook["refund"]>,
  paymentReference: string | null,
): Promise<Settlement> {
  if (refund.requestId && (await refundRequestsReady(context.db))) {
    const settled = await settleRefund(context, branchId, refund.requestId, refund, "webhook");
    if (settled.paymentId) return { ...settled, invoiceId: null };
  }
  const payment = await context.db.one<{ id: string }>(
    "SELECT id FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=$3",
    [branchId, PAYMENT_PROVIDER, paymentReference],
  );
  return { status: "unmatched", paymentId: payment?.id ?? null, invoiceId: null };
}

async function receivePaymentWebhook(context: Context) {
  const branchId = string(context.params.branchId, "branchId", 64);
  const rawBody = await readBoundedText(context.request, 262_144);
  if (!rawBody) {
    invalid("Webhook payload is missing.");
  }

  const rejectWebhook = async () => {
    await throttle(context, "webhook_fail", branchId, 10, "ip");
    await throttle(context, "webhook_fail", branchId, 10, "global");
    throw new Problem(401, "invalid-webhook-signature", "Webhook authentication failed.");
  };

  const connector = await context.db.one<{ provider: string; enabled: boolean; secret_ciphertext: string | null }>(
    "SELECT provider, enabled, secret_ciphertext FROM forge.provider_connectors WHERE branch_id=$1 AND category='payment'",
    [branchId],
  );
  if (!connector?.enabled || !connector.secret_ciphertext || connector.provider !== PAYMENT_PROVIDER) {
    await rejectWebhook();
  }

  const activeConnector = connector!;
  const signingSecret = decryptProviderSecret(activeConnector.secret_ciphertext!, `provider:${branchId}:payment`);
  if (!verifyRazorpaySignature(rawBody, context.request.headers.get(RAZORPAY_SIGNATURE_HEADER), signingSecret)) {
    await rejectWebhook();
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    invalid("Webhook body must be valid JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid("Webhook body must be a JSON object.");
  const hook = parseRazorpayWebhook(parsed);
  const { externalEventId, invoiceId, invoiceNumber, amountMinor, currency } = hook;
  const eventType = hook.event;
  const externalRef = hook.refund?.id ?? hook.paymentReference;

  return context.db.transaction(async () => {
    const webhookId = id("pwh");
    const insertedEvent = await context.db.one<{ id: string }>(
      `INSERT INTO forge.payment_webhook_events
         (id, branch_id, provider, external_event_id, event_type, signature_verified,
          invoice_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8, 'pending', $9::jsonb, now())
       ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING
       RETURNING id`,
      [
        webhookId,
        branchId,
        activeConnector.provider,
        externalEventId,
        eventType,
        invoiceId,
        amountMinor,
        currency,
        JSON.stringify({ eventType, invoiceNumber, invoiceId, externalRef }),
      ],
    );

    if (!insertedEvent) {
      return { accepted: true, duplicate: true, externalEventId };
    }

    let result: Settlement = { status: "unmatched", paymentId: null, invoiceId: null };
    if (
      CAPTURE_EVENTS.has(eventType) &&
      hook.paymentStatus === "captured" &&
      externalRef &&
      amountMinor !== null &&
      currency
    ) {
      // A link Forge made carries its request id; that finds the invoice even when an event leaves the notes out.
      const request = hook.requestId
        ? await context.db.one<{ id: string; invoice_id: string }>(
            "SELECT id, invoice_id FROM forge.payment_requests WHERE branch_id=$1 AND id=$2",
            [branchId, hook.requestId],
          )
        : null;
      result = await settleCapture(context, branchId, {
        invoiceId: request?.invoice_id ?? invoiceId,
        invoiceNumber,
        paymentReference: externalRef,
        amountMinor,
        currency,
        recordedBy: `webhook:${activeConnector.provider}`,
      });
      if (request) await finishRequest(context, branchId, request.id, externalRef, result);
    } else if (hook.refund) {
      result = await settleRefundEvent(context, branchId, hook.refund, hook.paymentReference);
    }
    const { status, paymentId, invoiceId: matchedInvoiceId } = result;

    await context.db.rows(
      `UPDATE forge.payment_webhook_events
       SET invoice_id=coalesce($2, invoice_id), payment_id=$3, reconciliation_status=$4, processed_at=now()
       WHERE id=$1`,
      [webhookId, matchedInvoiceId, paymentId, status],
    );
    await context.db.rows(
      "UPDATE forge.provider_connectors SET last_verified_at=now(), last_error=NULL WHERE branch_id=$1 AND category='payment'",
      [branchId],
    );

    await audit(
      context,
      "payment.webhook_ingested",
      "payment_webhook_event",
      webhookId,
      { provider: activeConnector.provider, externalEventId, status, paymentId },
      { userId: `webhook:${activeConnector.provider}`, role: "owner", branchId },
    );

    return { accepted: true, duplicate: false, id: webhookId, status, paymentId, invoiceId: matchedInvoiceId };
  });
}

interface PaymentRequestRow {
  id: string;
  invoice_id: string;
  amount_minor: string;
  currency: string;
  status: "open" | "paid" | "review" | "cancelled" | "expired";
  provider_link_id: string | null;
  pay_url: string | null;
  payment_id: string | null;
  expires_at: Date;
}
const REQUEST_COLUMNS =
  "id, invoice_id, amount_minor, currency, status, provider_link_id, pay_url, payment_id, expires_at";

/**
 * Whether 20261223090000_online_payments.sql is applied. Until it is, invoices, branches and messages keep working and
 * only Pay now is refused. A yes is remembered per process.
 */
let onlinePaymentsApplied = false;
export async function onlinePaymentsReady(context: Pick<Context, "db">): Promise<boolean> {
  if (onlinePaymentsApplied) return true;
  const row = await context.db.one<{ ready: boolean }>(
    "SELECT to_regclass('forge.payment_requests') IS NOT NULL AS ready",
  );
  return (onlinePaymentsApplied = row?.ready === true);
}

export async function requireOnlinePayments(context: Context): Promise<void> {
  if (!(await onlinePaymentsReady(context))) {
    conflict("Pay now needs the latest database update first. Record the payment by hand until then.");
  }
}

function projectRequest(row: PaymentRequestRow, keyId: string | null) {
  return {
    id: row.id,
    status: row.status,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    payUrl: row.status === "open" ? row.pay_url : null,
    expiresAt: row.expires_at,
    paymentId: row.payment_id,
    testMode: isTestKey(keyId),
  };
}

function readRequest(context: Context, branchId: string, invoiceId: string, requestId: string) {
  return context.db.one<PaymentRequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM forge.payment_requests WHERE branch_id=$1 AND invoice_id=$2 AND id=$3`,
    [branchId, invoiceId, requestId],
  );
}

async function closeRequest(context: Context, requestId: string, status: "cancelled" | "expired", error?: string) {
  await context.db.rows(
    `UPDATE forge.payment_requests SET status=$2, last_error=$3, updated_at=now() WHERE id=$1 AND status='open'`,
    [requestId, status, error ?? null],
  );
}

/** Records a payment read from Razorpay itself, for a branch whose webhook is late or was never set up. */
async function settleRequest(context: Context, branchId: string, row: PaymentRequestRow, paid: CapturedPayment) {
  await context.db.transaction(async () => {
    const result = await settleCapture(context, branchId, {
      invoiceId: row.invoice_id,
      invoiceNumber: null,
      paymentReference: paid.id,
      amountMinor: paid.amountMinor,
      currency: row.currency,
      recordedBy: `online:${PAYMENT_PROVIDER}`,
    });
    await finishRequest(context, branchId, row.id, paid.id, result);
    if (result.status === "unmatched") {
      // Puts the money on the owner's alerts, exactly like a webhook that matches no open invoice.
      await context.db.rows(
        `INSERT INTO forge.payment_webhook_events
           (id, branch_id, provider, external_event_id, event_type, signature_verified,
            invoice_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at, processed_at)
         VALUES ($1, $2, $3, $4, 'payment_link.checked', false, $5, $6, $7, 'unmatched', $8::jsonb, now(), now())
         ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING`,
        [
          id("pwh"),
          branchId,
          PAYMENT_PROVIDER,
          `payment_link.checked:${paid.id}`,
          row.invoice_id,
          paid.amountMinor,
          row.currency,
          JSON.stringify({ eventType: "payment_link.checked", invoiceId: row.invoice_id, externalRef: paid.id }),
        ],
      );
    }
    await audit(
      context,
      "payment.online_confirmed",
      "payment_request",
      row.id,
      { provider: PAYMENT_PROVIDER, status: result.status, paymentId: result.paymentId },
      { userId: `online:${PAYMENT_PROVIDER}`, role: "owner", branchId },
    );
  });
}

async function applyLink(context: Context, branchId: string, row: PaymentRequestRow, link: PaymentLink) {
  if (link.captured) await settleRequest(context, branchId, row, link.captured);
  else if (link.status === "cancelled" || link.status === "expired") await closeRequest(context, row.id, link.status);
}

/** Asks Razorpay for the request's link. Safe to repeat: the request id is the link's unique reference. */
async function ensureLink(
  context: Context,
  keys: RazorpayKeys,
  row: PaymentRequestRow,
  number: string,
  isNew: boolean,
) {
  let link = isNew ? null : await findPaymentLink(keys, row.id);
  if (!link) {
    try {
      link = await createPaymentLink(keys, {
        referenceId: row.id,
        amountMinor: Number(row.amount_minor),
        currency: row.currency,
        description: `Invoice ${number}`,
        expiresAt: row.expires_at,
        notes: { forge_invoice_id: row.invoice_id, forge_invoice_number: number },
      });
    } catch (error) {
      if (!(error instanceof RazorpayRefusal)) throw error;
      // Another desk may have made it a moment ago; anything else is a real refusal, told in Razorpay's own words.
      link = await findPaymentLink(keys, row.id);
      if (!link) {
        await closeRequest(context, row.id, "cancelled", error.message);
        throw new Problem(409, "payment-provider-refused", `Razorpay refused the payment: ${error.message}`);
      }
    }
  }
  await context.db.rows(
    `UPDATE forge.payment_requests SET provider_link_id=$2, pay_url=$3, last_checked_at=now(), updated_at=now() WHERE id=$1`,
    [row.id, link.id, link.url],
  );
  return link;
}

/** Stops a link so it can no longer be paid. If it was paid a moment earlier, that payment is recorded instead. */
async function cancelRequest(context: Context, branchId: string, keys: RazorpayKeys | null, row: PaymentRequestRow) {
  if (row.status !== "open") return;
  const linkId = keys ? (row.provider_link_id ?? (await findPaymentLink(keys, row.id))?.id) : null;
  if (keys && linkId) {
    try {
      await cancelPaymentLink(keys, linkId);
    } catch (error) {
      if (!(error instanceof RazorpayRefusal)) throw error;
      const link = await getPaymentLink(keys, linkId);
      if (link.status === "created") throw new Problem(409, "payment-in-progress", "The payment is still in progress.");
      await applyLink(context, branchId, row, link);
      return;
    }
  }
  await closeRequest(context, row.id, "cancelled");
}

/**
 * POST /invoices/{id}/online-payment.
 *   {amountMinor}               start: returns the invoice's waiting link, making it when there is none
 *   {requestId}                 check: the request's state, recording the payment when Razorpay has it
 *   {requestId, cancel: true}   stop: the link can no longer be paid
 * A member reaches only their own invoices, pays all that is still due (an amount they send is ignored) and cannot stop
 * a link: the desk may be collecting with it, and one nobody pays ends by itself.
 * Needs no Idempotency-Key: an invoice has one waiting request at a time, and money is recorded once per Razorpay id.
 */
async function onlinePayment(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const requestId = optional(input.requestId, "requestId", 64);
  const isMember = actor.role === "member";
  const amountMinor = requestId || isMember ? null : integer(input.amountMinor, "amountMinor", 1);
  const invoice = await context.db.one<{ id: string; number: string }>(
    "SELECT id, number FROM forge.invoices WHERE branch_id=$1 AND id=$2 AND (NOT $3::bool OR member_id=$4::text)",
    [actor.branchId, context.params.id, isMember, actor.memberId],
  );
  if (!invoice) missing("Invoice not found.");
  const keys = await paymentKeys(context, actor.branchId);

  if (requestId) {
    if (isMember && input.cancel === true) forbidden("Only the front desk can stop an online payment.");
    let row = await readRequest(context, actor.branchId, invoice.id, requestId);
    if (!row) missing("Payment request not found.");
    if (row.status === "open") {
      if (input.cancel === true) await cancelRequest(context, actor.branchId, keys, row);
      else if (keys) await checkRequest(context, actor.branchId, keys, row, invoice.number);
      row = (await readRequest(context, actor.branchId, invoice.id, requestId)) ?? row;
    }
    return projectRequest(row, keys?.keyId ?? null);
  }

  if (!keys) conflict("Connect Razorpay to take online payments.", "online-payments-not-connected");
  if (amountMinor !== null && amountMinor < MIN_AMOUNT_MINOR) invalid(TOO_SMALL);
  await throttle(context, "online-payment-start", actor.userId, 10, "global");

  let started = await openRequest(context, invoice.id, amountMinor);
  if (started.replace) {
    // The amount changed, or the old link is about to expire. Close it first: two live links could both be paid.
    await cancelRequest(context, actor.branchId, keys, started.row);
    const closed = await readRequest(context, actor.branchId, invoice.id, started.row.id);
    if (closed && (closed.status === "paid" || closed.status === "review")) return projectRequest(closed, keys.keyId);
    started = await openRequest(context, invoice.id, amountMinor);
    if (started.replace) conflict("Another online payment for this invoice was just started. Try again.");
  }
  const { row, isNew } = started;
  if (row.provider_link_id) await checkRequest(context, actor.branchId, keys, row, invoice.number);
  else await applyLink(context, actor.branchId, row, await ensureLink(context, keys, row, invoice.number, isNew));
  return projectRequest((await readRequest(context, actor.branchId, invoice.id, row.id)) ?? row, keys.keyId);
}

async function checkRequest(
  context: Context,
  branchId: string,
  keys: RazorpayKeys,
  row: PaymentRequestRow,
  invoiceNumber: string,
) {
  if (!row.provider_link_id) {
    await applyLink(context, branchId, row, await ensureLink(context, keys, row, invoiceNumber, false));
    return;
  }
  const claimed = await context.db.one<{ id: string }>(
    `UPDATE forge.payment_requests SET last_checked_at=now()
     WHERE id=$1 AND status='open'
       AND (last_checked_at IS NULL OR last_checked_at <= now() - make_interval(secs => $2)) RETURNING id`,
    [row.id, CHECK_INTERVAL_SECONDS],
  );
  if (claimed) await applyLink(context, branchId, row, await getPaymentLink(keys, row.provider_link_id));
}

/** For the five-minute job's one read of what is due; b is the branch. Only valid once onlinePaymentsReady(). */
export const PAYMENTS_DUE = `EXISTS (SELECT 1 FROM forge.payment_requests r
  JOIN forge.provider_connectors c ON c.branch_id=r.branch_id AND c.category='payment' AND c.enabled
    AND c.api_key_ciphertext IS NOT NULL
  WHERE r.branch_id=b.id AND r.status='open' AND ${CHECK_DUE})`;

/**
 * Asks Razorpay about the branch's open links, for money nobody was looking for: the webhook was never set up or did not
 * arrive, and the payment screen is closed. Never makes a link: one that was never made has nobody to pay it. Returns
 * how many were paid.
 */
export async function checkOpenPayments(context: Context, branchId: string): Promise<number> {
  const keys = await paymentKeys(context, branchId);
  if (!keys) return 0;
  // Claimed first, so two runs never ask about the same one and a link that cannot be read does not hold up the rest.
  const rows = await context.db.rows<PaymentRequestRow>(
    `UPDATE forge.payment_requests SET last_checked_at=now()
     WHERE id IN (SELECT r.id FROM forge.payment_requests r
       WHERE r.branch_id=$1 AND r.status='open' AND ${CHECK_DUE}
       ORDER BY r.last_checked_at NULLS FIRST LIMIT $2 FOR UPDATE SKIP LOCKED)
     RETURNING ${REQUEST_COLUMNS}`,
    [branchId, CHECKS_PER_RUN],
  );
  let paid = 0;
  let failure: unknown;
  for (const row of rows) {
    try {
      const link = row.provider_link_id
        ? await getPaymentLink(keys, row.provider_link_id)
        : await findPaymentLink(keys, row.id);
      if (link) await applyLink(context, branchId, row, link);
      else if (row.expires_at <= new Date()) await closeRequest(context, row.id, "expired");
      if (link?.captured) paid += 1;
    } catch (error) {
      failure ??= error;
      // Razorpay itself is not answering, so the rest would only wait for the same time-out.
      if (error instanceof Problem && error.code.startsWith("payment-provider-")) break;
    }
  }
  if (failure) throw failure;
  return paid;
}

/**
 * The invoice's waiting request, or a new one. `replace` marks a waiting request that no longer fits. Without an amount
 * it is for everything still due, read under the invoice's lock.
 */
async function openRequest(context: Context, invoiceId: string, wantedMinor: number | null) {
  const actor = identify(context);
  return context.db.transaction(async () => {
    await context.db.one("SELECT id FROM forge.invoices WHERE branch_id=$1 AND id=$2 FOR UPDATE", [
      actor.branchId,
      invoiceId,
    ]);
    const invoice = await context.db.one<{ currency: string; status: string; due: string; member_status: string }>(
      `SELECT i.currency, i.status, m.status AS member_status,
         i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0) AS due
       FROM forge.invoices i JOIN forge.members m ON m.id=i.member_id WHERE i.branch_id=$1 AND i.id=$2`,
      [actor.branchId, invoiceId],
    );
    if (!invoice) missing("Invoice not found.");
    if (invoice.member_status === "anonymized") conflict("Cannot record payment for an anonymized member.");
    if (invoice.status === "void" || BigInt(invoice.due) <= 0n) conflict("This invoice has nothing left to pay.");
    const amountMinor = wantedMinor ?? Number(invoice.due);
    if (BigInt(amountMinor) > BigInt(invoice.due)) invalid("Allocation exceeds invoice outstanding balance.");
    if (amountMinor < MIN_AMOUNT_MINOR) invalid(TOO_SMALL);

    const waiting = await context.db.one<PaymentRequestRow>(
      `SELECT ${REQUEST_COLUMNS} FROM forge.payment_requests WHERE branch_id=$1 AND invoice_id=$2 AND status='open'`,
      [actor.branchId, invoiceId],
    );
    if (waiting) {
      const fits =
        Number(waiting.amount_minor) === amountMinor &&
        waiting.expires_at.getTime() - Date.now() > LINK_MIN_REMAINING_MS;
      return { row: waiting, isNew: false, replace: !fits };
    }
    const requestId = id("opr");
    const row = await context.db.one<PaymentRequestRow>(
      `INSERT INTO forge.payment_requests
         (id, branch_id, invoice_id, provider, amount_minor, currency, status, expires_at, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, $8, now(), now())
       RETURNING ${REQUEST_COLUMNS}`,
      [
        requestId,
        actor.branchId,
        invoiceId,
        PAYMENT_PROVIDER,
        amountMinor,
        invoice.currency,
        new Date(Date.now() + LINK_LIFETIME_MS),
        actor.userId,
      ],
    );
    await audit(context, "payment.online_requested", "payment_request", requestId, {
      invoiceId,
      amountMinor,
      currency: invoice.currency,
    });
    return { row: row!, isNew: true, replace: false };
  });
}

/** The request somebody can still pay on this invoice (GET /invoices/{id}); null when there is none. */
export async function waitingOnlinePayment(context: Context, invoiceId: string) {
  if (!(await onlinePaymentsReady(context))) return null;
  return (
    (await context.db.one(
      `SELECT id, amount_minor::float8 AS "amountMinor", expires_at AS "expiresAt"
       FROM forge.payment_requests WHERE branch_id=$1 AND invoice_id=$2 AND status='open' AND expires_at > now()`,
      [identify(context).branchId, invoiceId],
    )) ?? null
  );
}

/**
 * After the desk recorded a payment or voided the invoice: a waiting link for more than is still due is stopped, so the
 * member cannot pay twice. Best effort, after the commit: the desk's own payment never fails because of Razorpay, and a
 * link that could not be stopped ends on the owner's alerts if somebody pays it.
 */
export async function stopSettledOnlinePayments(context: Context, invoiceIds: readonly string[]): Promise<void> {
  if (!invoiceIds.length) return;
  try {
    if (!(await onlinePaymentsReady(context))) return;
    const { branchId } = identify(context);
    const rows = await context.db.rows<PaymentRequestRow>(
      `SELECT ${REQUEST_COLUMNS.split(", ")
        .map((column) => `r.${column}`)
        .join(", ")}
       FROM forge.payment_requests r JOIN forge.invoices i ON i.id=r.invoice_id
       WHERE r.branch_id=$1 AND r.invoice_id=ANY($2::text[]) AND r.status='open'
         AND (i.status='void' OR r.amount_minor > i.total_minor
           - coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))`,
      [branchId, invoiceIds],
    );
    if (!rows.length) return;
    const keys = await paymentKeys(context, branchId);
    for (const row of rows) await cancelRequest(context, branchId, keys, row);
  } catch (error) {
    console.warn("[Forge API] A waiting online payment could not be stopped.", {
      reason: error instanceof Problem ? error.code : "unexpected",
    });
  }
}

export const onlinePaymentRoutes: Route[] = [
  { method: "POST", path: "/invoices/{id}/online-payment", access: payers, handler: onlinePayment },
  { method: "POST", path: "/webhooks/payments/{branchId}", access: "public", handler: receivePaymentWebhook },
];
