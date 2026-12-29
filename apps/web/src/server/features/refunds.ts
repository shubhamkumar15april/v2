// Refunds of a payment (POST /payments/{id}/refunds). Two ways, one ledger entry:
//   - the owner already gave the money back by hand: the refund is recorded at once;
//   - `throughProvider`: Razorpay is asked to send it back. The ledger is written only when Razorpay says it went back,
//     which may be in its answer, in a webhook (online-payments.ts) or seen by the five-minute job (scheduled-jobs.ts).
// Above the organization's limit neither happens yet: the refund waits until somebody else who may refund approves it.
import { identify, type Context } from "../api/context";
import { choice, integer, json, string, type Data } from "../api/input";
import { managesAssignments } from "../domain/permissions";
import { conflict, forbidden, invalid, missing, Problem } from "../domain/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import {
  createRefund,
  findRefund,
  RazorpayRefusal,
  REFUND_REQUEST_PREFIX,
  type ProviderRefund,
  type RazorpayKeys,
} from "../platform/razorpay";
import { overLimit } from "../services/approvals";
import { audit } from "../services/audit";
import { idempotent } from "../services/idempotency";
import {
  cashTime,
  amountRows,
  checkRefund,
  insertAllocations,
  lockInvoices,
  lockPayment,
  type Allocation,
  type LedgerActor,
  type LedgerPayment,
} from "../services/payment-ledger";
import { PAYMENT_PROVIDER, paymentKeys } from "../services/payment-provider";
import { columnReady } from "../services/table-ready";
import { verifyOwnerStepUp, withoutStepUpSecrets } from "./identity/mfa";

/** Waiting refunds looked at per branch and run of the five-minute job. */
const CHECKS_PER_RUN = 20;
/** Every run for the first hour, then once an hour: Razorpay may take days to finish a refund. */
const CHECK_DUE = `(r.last_checked_at IS NULL OR r.last_checked_at <= now() -
  CASE WHEN r.created_at > now() - interval '1 hour' THEN interval '4 minutes' ELSE interval '1 hour' END)`;

interface RefundRequestRow {
  id: string;
  payment_id: string;
  payment_reference: string;
  amount_minor: string;
  currency: string;
  reason: string;
  deallocations: Allocation[];
  status: "pending" | "processed" | "failed" | "review" | "awaiting_approval" | "declined";
  provider_refund_id: string | null;
  created_by: string;
  decided_by: string | null;
}
const REQUEST = `SELECT r.id, r.payment_id, p.external_reference AS payment_reference, r.amount_minor, r.currency, r.reason,
    r.deallocations, r.status, r.provider_refund_id, r.created_by,
    to_jsonb(r)->>'decided_by' AS decided_by
  FROM forge.payment_refund_requests r JOIN forge.payments p ON p.id=r.payment_id`;
const PROJECTION = `r.id, r.amount_minor::float8 AS "amountMinor", r.reason, r.status, r.last_error AS "failureReason",
  r.refund_id AS "refundId", r.created_at AS "createdAt",
  (SELECT u.display_name FROM forge.users u WHERE u.id=r.created_by) AS "requestedByName",
  (SELECT u.display_name FROM forge.users u WHERE u.id=to_jsonb(r)->>'decided_by') AS "decidedByName"`;

const readyForApprovals = (context: Pick<Context, "db">) =>
  columnReady(context, "forge.payment_refund_requests", "decided_by");

interface RefundAsked {
  amountMinor: number;
  reason: string;
  deallocations: Allocation[];
}

async function storeRequest(
  context: Context,
  payment: LedgerPayment,
  refund: RefundAsked,
  how: { status: "pending" | "awaiting_approval"; provider: string },
): Promise<string> {
  const { branchId, userId } = identify(context);
  const requestId = id(REFUND_REQUEST_PREFIX);
  await insert(context.db, "payment_refund_requests", {
    id: requestId,
    branch_id: branchId,
    payment_id: payment.id,
    provider: how.provider,
    amount_minor: refund.amountMinor,
    currency: payment.currency,
    reason: refund.reason,
    deallocations: JSON.stringify(refund.deallocations),
    status: how.status,
    last_checked_at: how.status === "pending" ? new Date() : null,
    created_by: userId,
    created_at: new Date(),
    updated_at: new Date(),
    // Its default, true, is right for the ones sent at once, also in a database that does not have the column yet.
    ...(how.status === "awaiting_approval" ? { through_provider: how.provider === PAYMENT_PROVIDER } : {}),
  });
  const about = { paymentId: payment.id, amountMinor: refund.amountMinor, provider: how.provider };
  const action = how.status === "pending" ? "payment.refund_requested" : "payment.refund_approval_requested";
  await audit(context, action, "payment_refund_request", requestId, about);
  return requestId;
}

/** Marks a refund that was recorded by hand. */
const BY_HAND = "manual";

function presentRequest(context: Context, branchId: string, requestId: string) {
  return context.db.one(`SELECT ${PROJECTION} FROM forge.payment_refund_requests r WHERE r.branch_id=$1 AND r.id=$2`, [
    branchId,
    requestId,
  ]);
}

/**
 * Whether 20261224180000_payment_refund_requests.sql is applied. Until it is, refunds made by hand are recorded as
 * before and only sending one through Razorpay is refused. A yes is remembered per process.
 */
let refundRequestsApplied = false;
export async function refundRequestsReady(db: Context["db"]): Promise<boolean> {
  if (refundRequestsApplied) return true;
  const row = await db.one<{ ready: boolean }>(
    "SELECT to_regclass('forge.payment_refund_requests') IS NOT NULL AS ready",
  );
  return (refundRequestsApplied = row?.ready === true);
}

/** While one is on its way, another refund could spend the same money or make its invoice split wrong. */
async function refuseWhilePending(context: Context, paymentId: string) {
  const pending = await context.db.one<{ status: string }>(
    "SELECT status FROM forge.payment_refund_requests WHERE payment_id=$1 AND status IN ('pending','awaiting_approval')",
    [paymentId],
  );
  if (pending?.status === "awaiting_approval")
    conflict("A refund of this payment is already waiting for approval.", "refund-in-progress");
  if (pending) conflict("A refund of this payment is already on its way through Razorpay.", "refund-in-progress");
}

async function writeRefund(
  context: Context,
  actor: LedgerActor,
  payment: LedgerPayment,
  refund: RefundAsked,
  requestedBy = actor.userId,
) {
  const recorded = { id: id("ref"), paymentId: payment.id, amountMinor: refund.amountMinor, reason: refund.reason };
  const createdAt = payment.method === "cash" ? await cashTime(context, actor.branchId) : new Date();
  await insert(context.db, "refunds", {
    id: recorded.id,
    branch_id: actor.branchId,
    payment_id: payment.id,
    amount_minor: refund.amountMinor,
    reason: refund.reason,
    approved_by: actor.userId,
    created_by: requestedBy,
    created_at: createdAt,
  });
  const negativeAllocations = await insertAllocations(context, actor, payment.id, refund.deallocations, recorded);
  return { recorded, negativeAllocations };
}

export async function refundPayment(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const amountMinor = integer(input.amountMinor, "amountMinor", 1);
  const reason = string(input.reason, "reason", 300);
  const deallocations = amountRows(input.deallocations);
  // Money leaves the business: the Owner re-authenticates (password, plus MFA when enrolled).
  await verifyOwnerStepUp(context, input, "payment.refund");
  const refund = { amountMinor, reason, deallocations };
  if (input.throughProvider === true) return refundThroughProvider(context, withoutStepUpSecrets(input), refund);

  const tracked = await refundRequestsReady(context.db);
  return idempotent(context, withoutStepUpSecrets(input), async () => {
    const payment = await lockPayment(context, actor.branchId, context.params.id!);
    if (tracked) await refuseWhilePending(context, payment.id);
    await lockInvoices(
      context,
      actor.branchId,
      deallocations.map((row) => row.invoiceId),
    );
    const left = await checkRefund(context, payment, amountMinor, deallocations);
    if (await overLimit(context, "refund", amountMinor, payment.currency)) {
      const requestId = await storeRequest(context, payment, refund, {
        status: "awaiting_approval",
        provider: BY_HAND,
      });
      const body = await presentRequest(context, actor.branchId, requestId);
      return { status: 202, location: `/payments/${payment.id}`, body: body! };
    }
    const { recorded, negativeAllocations } = await writeRefund(context, actor, payment, refund);
    await audit(context, "payment.refunded", "refund", recorded.id, { paymentId: payment.id, amountMinor });
    return {
      status: 201,
      location: `/payments/${payment.id}`,
      body: { refund: recorded, negativeAllocations, ...left },
    };
  });
}

/**
 * Stores what is asked for, then asks Razorpay, then records the outcome: the call is never made inside a transaction,
 * and a retry with the same Idempotency-Key carries on with the same request. Always 202 with the request's state now.
 */
async function refundThroughProvider(context: Context, payload: Data, refund: RefundAsked) {
  const { branchId } = identify(context);
  if (!(await refundRequestsReady(context.db))) {
    conflict(
      "Refunds through Razorpay need the latest database update first. Refund it in your Razorpay account and record it here until then.",
    );
  }
  const keys = await paymentKeys(context, branchId);
  if (!keys) conflict("Connect Razorpay to send a refund through it.", "online-payments-not-connected");

  let isNew = false;
  const stored = await idempotent(context, payload, async () => {
    const payment = await lockPayment(context, branchId, context.params.id!);
    if (payment.method !== PAYMENT_PROVIDER || !payment.externalReference) {
      invalid("Only a payment made through Razorpay can be refunded through Razorpay.");
    }
    await refuseWhilePending(context, payment.id);
    await lockInvoices(
      context,
      branchId,
      refund.deallocations.map((row) => row.invoiceId),
    );
    await checkRefund(context, payment, refund.amountMinor, refund.deallocations);
    const waits = await overLimit(context, "refund", refund.amountMinor, payment.currency);
    const status = waits ? "awaiting_approval" : "pending";
    const requestId = await storeRequest(context, payment, refund, { status, provider: PAYMENT_PROVIDER });
    isNew = true;
    return { status: 202, location: `/payments/${payment.id}`, body: { id: requestId } };
  });

  const { id: requestId } = (await stored.json()) as { id: string };
  await sendRequest(context, branchId, keys, requestId, isNew);
  return context.respond(await presentRequest(context, branchId, requestId), 202);
}

/** Sends a waiting refund to Razorpay and records the answer, if there is one. */
async function sendRequest(context: Context, branchId: string, keys: RazorpayKeys, requestId: string, isNew: boolean) {
  const row = await readRequest(context, branchId, requestId);
  if (row?.status !== "pending") return;
  try {
    await advanceRefund(context, branchId, keys, row, isNew);
  } catch (error) {
    // No usable answer. It may have been sent, so it stays pending: the webhook or the next run finds out.
    if (!(error instanceof Problem) || !error.code.startsWith("payment-provider-")) throw error;
  }
}

/**
 * POST /refund-requests/{id}/decision: somebody else who may refund approves a waiting refund, or turns it down. The
 * person who asked can only take it back. Approving is when the money leaves, so everything about the payment is
 * checked again and the approver gives their own password.
 */
export async function decideRefund(context: Context) {
  const actor = identify(context);
  const { branchId, userId } = actor;
  const input = await json(context);
  const approve = choice(input.decision, "decision", ["approve", "decline"]) === "approve";
  const requestId = context.params.id!;
  const waiting = (await readyForApprovals(context)) ? await readRequest(context, branchId, requestId) : undefined;
  if (!waiting) missing("Refund request not found.");
  if (approve && waiting.created_by === userId) forbidden("Somebody else has to approve a refund that you asked for.");
  if (approve) await verifyOwnerStepUp(context, input, "payment.refund_approve");
  let send = false;
  let keys: RazorpayKeys | null = null;
  const stored = await idempotent(context, withoutStepUpSecrets(input), async () => {
    const payment = await lockPayment(context, branchId, waiting.payment_id);
    const row = await context.db.one<{ status: string; through_provider: boolean }>(
      "SELECT status,through_provider FROM forge.payment_refund_requests WHERE branch_id=$1 AND id=$2 FOR UPDATE",
      [branchId, requestId],
    );
    if (row?.status !== "awaiting_approval") conflict("This refund has been decided already.", "refund-decided");
    const amountMinor = Number(waiting.amount_minor);
    const refund = { amountMinor, reason: waiting.reason, deallocations: waiting.deallocations };
    const decide = (status: string, refundId: string | null = null) =>
      context.db.rows(
        `UPDATE forge.payment_refund_requests SET status=$3,refund_id=$4,decided_by=$5,decided_at=now(),updated_at=now()
         WHERE branch_id=$1 AND id=$2`,
        [branchId, requestId, status, refundId, userId],
      );
    const about = { paymentId: payment.id, amountMinor, requestedBy: waiting.created_by };
    if (!approve) {
      await decide("declined");
      await audit(context, "payment.refund_declined", "payment_refund_request", requestId, about);
    } else {
      await lockInvoices(
        context,
        branchId,
        refund.deallocations.map((item) => item.invoiceId),
      );
      await checkRefund(context, payment, amountMinor, refund.deallocations);
      if (row.through_provider) {
        keys = await paymentKeys(context, branchId);
        if (!keys) conflict("Connect Razorpay to send a refund through it.", "online-payments-not-connected");
        await decide("pending");
        send = true;
      } else {
        const { recorded } = await writeRefund(context, actor, payment, refund, waiting.created_by);
        await decide("processed", recorded.id);
        await audit(context, "payment.refunded", "refund", recorded.id, { ...about, requestId });
      }
      await audit(context, "payment.refund_approved", "payment_refund_request", requestId, about);
    }
    return { status: 200, body: { id: requestId } };
  });
  if (!stored.ok) return stored;
  if (send && keys) await sendRequest(context, branchId, keys, requestId, true);
  return presentRequest(context, branchId, requestId);
}

function readRequest(context: Context, branchId: string, requestId: string) {
  return context.db.one<RefundRequestRow>(`${REQUEST} WHERE r.branch_id=$1 AND r.id=$2`, [branchId, requestId]);
}

/** Finds the refund at Razorpay, or asks for it, and records what came of it. Safe to repeat. */
async function advanceRefund(
  context: Context,
  branchId: string,
  keys: RazorpayKeys,
  row: RefundRequestRow,
  isNew: boolean,
) {
  const lookUp = () =>
    findRefund(keys, row.payment_reference, row.id).catch((error: unknown) => {
      if (error instanceof RazorpayRefusal) return null;
      throw error;
    });
  let refund = isNew ? null : await lookUp();
  if (!refund) {
    // Razorpay made it before but does not show it now. Never ask for the same money twice.
    if (row.provider_refund_id) return;
    try {
      refund = await createRefund(keys, {
        paymentId: row.payment_reference,
        requestId: row.id,
        amountMinor: Number(row.amount_minor),
      });
    } catch (error) {
      if (error instanceof Problem && error.code === "payment-provider-keys-rejected") {
        return failRefund(context, branchId, row, error.message);
      }
      if (!(error instanceof RazorpayRefusal)) throw error;
      // 409: Razorpay is still working on this very request.
      if (error.status === 409) return;
      refund = await lookUp();
      if (!refund) return failRefund(context, branchId, row, error.message);
    }
  }
  await settleRefund(context, branchId, row.id, refund, "online");
}

/** Razorpay did not take the refund at all, so there is nothing at Razorpay to follow. */
async function failRefund(context: Context, branchId: string, row: RefundRequestRow, message: string) {
  await context.db.transaction(async () => {
    await lockPayment(context, branchId, row.payment_id);
    const failed = await context.db.one(
      `UPDATE forge.payment_refund_requests SET status='failed', last_error=$3, last_checked_at=now(), updated_at=now()
       WHERE branch_id=$1 AND id=$2 AND status='pending' RETURNING id`,
      [branchId, row.id, message.slice(0, 300)],
    );
    if (failed) await auditOutcome(context, branchId, "payment.refund_failed", row, "online");
  });
}

const auditOutcome = (
  context: Context,
  branchId: string,
  action: string,
  row: RefundRequestRow,
  source: "online" | "webhook",
) =>
  audit(
    context,
    action,
    "payment_refund_request",
    row.id,
    { paymentId: row.payment_id, amountMinor: Number(row.amount_minor), provider: PAYMENT_PROVIDER },
    { userId: `${source}:${PAYMENT_PROVIDER}`, role: "owner", branchId },
  );

interface RefundSettlement {
  status: "matched" | "unmatched" | "duplicate";
  paymentId: string | null;
}

/**
 * Records what Razorpay says about a refund Forge asked for, once, whichever of the answer, the webhook and the job sees
 * it first. "unmatched" means nobody asked for it here, or the money went back but no longer fits the payment.
 */
export async function settleRefund(
  context: Context,
  branchId: string,
  requestId: string,
  refund: ProviderRefund,
  source: "online" | "webhook",
): Promise<RefundSettlement> {
  return context.db.transaction(async (): Promise<RefundSettlement> => {
    const known = await readRequest(context, branchId, requestId);
    if (!known) return { status: "unmatched", paymentId: null };
    const payment = await lockPayment(context, branchId, known.payment_id);
    // Read again after the lock: the webhook and the answer often arrive together.
    const row = (await readRequest(context, branchId, requestId))!;
    if (row.status === "processed" || row.status === "review") return { status: "duplicate", paymentId: payment.id };

    const update = (status: string, refundId: string | null, error: string | null) =>
      context.db.rows(
        `UPDATE forge.payment_refund_requests
         SET status=$3, provider_refund_id=$4, refund_id=$5, last_error=$6, last_checked_at=now(), updated_at=now()
         WHERE branch_id=$1 AND id=$2`,
        [branchId, row.id, status, refund.id, refundId, error],
      );

    if (refund.status === "failed") {
      if (row.status === "failed") return { status: "duplicate", paymentId: payment.id };
      await update("failed", null, "Razorpay could not send the money back.");
      await auditOutcome(context, branchId, "payment.refund_failed", row, source);
      if (source === "online") await tellOwner(context, branchId, row, refund, "refund.failed", "matched");
      return { status: "matched", paymentId: payment.id };
    }
    if (refund.status !== "processed") {
      if (row.status === "pending") await update("pending", null, null);
      return { status: "matched", paymentId: payment.id };
    }

    const deallocations = row.deallocations;
    const amountMinor = Number(row.amount_minor);
    try {
      if (refund.amountMinor !== amountMinor) conflict("Razorpay sent back a different amount.");
      await lockInvoices(
        context,
        branchId,
        deallocations.map((item) => item.invoiceId),
      );
      await checkRefund(context, payment, amountMinor, deallocations);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      await update("review", null, `The money went back, but it could not be recorded: ${error.message}`.slice(0, 300));
      await auditOutcome(context, branchId, "payment.refund_review", row, source);
      if (source === "online") await tellOwner(context, branchId, row, refund, "refund.processed", "unmatched");
      return { status: "unmatched", paymentId: payment.id };
    }
    // Whoever asked for it approved it, or a second person did, whoever brings the news.
    const { recorded } = await writeRefund(
      context,
      { branchId, userId: row.decided_by ?? row.created_by },
      payment,
      { amountMinor, reason: row.reason, deallocations },
      row.created_by,
    );
    await update("processed", recorded.id, null);
    await audit(
      context,
      "payment.refunded",
      "refund",
      recorded.id,
      { paymentId: payment.id, amountMinor, provider: PAYMENT_PROVIDER, requestId: row.id },
      { userId: `${source}:${PAYMENT_PROVIDER}`, role: "owner", branchId },
    );
    return { status: "matched", paymentId: payment.id };
  });
}

/** Puts it on the owner's alerts under the webhook's own event id, so the webhook that follows adds no second one. */
async function tellOwner(
  context: Context,
  branchId: string,
  row: RefundRequestRow,
  refund: ProviderRefund,
  eventType: "refund.failed" | "refund.processed",
  status: "matched" | "unmatched",
) {
  await context.db.rows(
    `INSERT INTO forge.payment_webhook_events
       (id, branch_id, provider, external_event_id, event_type, signature_verified,
        payment_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at, processed_at)
     VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9, $10::jsonb, now(), now())
     ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING`,
    [
      id("pwh"),
      branchId,
      PAYMENT_PROVIDER,
      `${eventType}:${refund.id}`,
      eventType,
      row.payment_id,
      refund.amountMinor,
      row.currency,
      status,
      JSON.stringify({ eventType, externalRef: refund.id }),
    ],
  );
}

/** For GET /payments/{id}: the refunds asked of Razorpay, and whether another can be sent that way. */
export async function providerRefunds(
  context: Context,
  payment: { id: string; method: string; externalReference: string | null },
) {
  const online = payment.method === PAYMENT_PROVIDER;
  // Without an organization's limit only a payment through Razorpay has requests.
  if (!(online || managesAssignments()) || !(await refundRequestsReady(context.db))) {
    return { refundRequests: [], canRefundOnline: false };
  }
  const { userId } = identify(context);
  const refundRequests = await context.db.rows(
    `SELECT ${PROJECTION}, r.created_by=$2 AS "requestedByMe"
     FROM forge.payment_refund_requests r WHERE r.payment_id=$1 ORDER BY r.created_at,r.id`,
    [payment.id, userId],
  );
  if (!online) return { refundRequests, canRefundOnline: false };
  const connected = await context.db.one(
    `SELECT provider FROM forge.provider_connectors
     WHERE branch_id=$1 AND category='payment' AND enabled AND api_key_id IS NOT NULL AND api_key_ciphertext IS NOT NULL`,
    [identify(context).branchId],
  );
  return { refundRequests, canRefundOnline: Boolean(payment.externalReference && connected) };
}

/** For the five-minute job's one read of what is due; b is the branch. Only valid once refundRequestsReady(). */
export const REFUNDS_DUE = `EXISTS (SELECT 1 FROM forge.payment_refund_requests r
  JOIN forge.provider_connectors c ON c.branch_id=r.branch_id AND c.category='payment' AND c.enabled
    AND c.api_key_ciphertext IS NOT NULL
  WHERE r.branch_id=b.id AND r.status='pending' AND ${CHECK_DUE})`;

/** Asks Razorpay about the branch's waiting refunds. Returns how many are settled now. */
export async function checkPendingRefunds(context: Context, branchId: string): Promise<number> {
  const keys = await paymentKeys(context, branchId);
  if (!keys) return 0;
  // Claimed first, so two runs never ask about the same one and a refund that cannot be read does not hold up the rest.
  const claimed = await context.db.rows<{ id: string }>(
    `UPDATE forge.payment_refund_requests SET last_checked_at=now()
     WHERE id IN (SELECT r.id FROM forge.payment_refund_requests r
       WHERE r.branch_id=$1 AND r.status='pending' AND ${CHECK_DUE}
       ORDER BY r.last_checked_at NULLS FIRST LIMIT $2 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [branchId, CHECKS_PER_RUN],
  );
  if (!claimed.length) return 0;
  const ids = claimed.map((row) => row.id);
  const rows = await context.db.rows<RefundRequestRow>(`${REQUEST} WHERE r.id=ANY($1::text[])`, [ids]);
  let failure: unknown;
  for (const row of rows) {
    try {
      await advanceRefund(context, branchId, keys, row, false);
    } catch (error) {
      failure ??= error;
      // Razorpay itself is not answering, so the rest would only wait for the same time-out.
      if (error instanceof Problem && error.code.startsWith("payment-provider-")) break;
    }
  }
  if (failure) throw failure;
  const settled = await context.db.one<{ count: number }>(
    "SELECT count(*)::int AS count FROM forge.payment_refund_requests WHERE id=ANY($1::text[]) AND status<>'pending'",
    [ids],
  );
  return settled?.count ?? 0;
}
