import { createHmac } from "node:crypto";
import { branch } from "./branches";
import { desk, management, owners, staff } from "../domain/access";
import { gymDay } from "../domain/dates";
import { created, identify, type Context, type Route } from "../api/context";
import { csvDownload } from "../api/csv";
import { choice, day, json, limit, object, optional, queryKeys, readBoundedText, string } from "../api/input";
import { conflict, invalid, Problem } from "../api/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import {
  assertSafeOutboundTarget,
  assertStrongConnectorSecret,
  readBoundedJsonResponse,
  redactUpstreamMessage,
} from "../platform/outbound-security";
import {
  computeRetryBackoffSeconds,
  decryptProviderSecret,
  encryptProviderSecret,
  maskProviderSecret,
  normalizeProviderEndpointUrl,
  RAZORPAY_SIGNATURE_HEADER,
  verifyRazorpaySignature,
} from "../platform/provider-crypto";
import { audit } from "../services/audit";
import { throttle } from "./identity/credentials";
import { member } from "./members";
import { verifyOwnerStepUp } from "./identity/mfa";

const CATEGORIES = ["payment", "messaging", "accounting"] as const;
/** Payments are collected through Razorpay only. */
const PAYMENT_PROVIDER = "razorpay";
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
}

/**
 * Reads a Razorpay webhook body (`{event, payload:{payment|order|payment_link:{entity}}}`). The event id is derived
 * from the signed body (event + entity id), never from the unsigned `X-Razorpay-Event-Id` header.
 * Invoice reference: notes.forge_invoice_id, then notes.forge_invoice_number, order.receipt, payment_link.reference_id.
 */
export function parseRazorpayWebhook(parsed: Record<string, unknown>): RazorpayWebhook {
  const event = string(parsed.event, "event", 64);
  const payment = entity(parsed.payload, "payment");
  const order = entity(parsed.payload, "order");
  const link = entity(parsed.payload, "payment_link");
  const paymentReference = text(payment?.id, 64);
  const entityId = paymentReference ?? text(order?.id, 64) ?? text(link?.id, 64);
  if (!entityId) invalid("Webhook payload has no payment, order or payment link entity.");
  const amount = payment?.amount;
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
  };
}
type ProviderCategory = (typeof CATEGORIES)[number];

interface ProviderConnectorRow {
  branch_id: string;
  category: ProviderCategory;
  provider: string;
  endpoint_url: string | null;
  secret_ciphertext: string | null;
  secret_mask: string | null;
  config_json: Record<string, unknown>;
  enabled: boolean;
  last_verified_at: Date | null;
  last_error: string | null;
  version: number;
  updated_at: Date;
}

function projectProvider(row: ProviderConnectorRow) {
  return {
    category: row.category,
    provider: row.provider,
    endpointUrl: row.endpoint_url,
    secretMask: row.secret_mask,
    config: row.config_json ?? {},
    enabled: row.enabled,
    lastVerifiedAt: row.last_verified_at,
    lastError: row.last_error,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

async function listProviders(context: Context) {
  queryKeys(context, []);
  const b = await branch(context);
  const rows = await context.db.rows<ProviderConnectorRow>(
    `SELECT branch_id, category, provider, endpoint_url, secret_mask, config_json, enabled,
       last_verified_at, last_error, version, updated_at
     FROM forge.provider_connectors WHERE branch_id=$1 ORDER BY category`,
    [b.id],
  );
  return { items: rows.map(projectProvider) };
}

async function upsertProvider(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "provider-config-write", b.id, 10, "global");
  const category = choice(context.params.category, "category", CATEGORIES) as ProviderCategory;
  const input = await json(context);
  const provider = string(input.provider, "provider", 64);
  if (category === "payment" && provider !== PAYMENT_PROVIDER) {
    invalid("Only razorpay is supported for payment integration.");
  }
  const enabled = input.enabled === true;
  const rawEndpoint = optional(input.endpointUrl, "endpointUrl", 500);
  const endpointUrl = rawEndpoint ? normalizeProviderEndpointUrl(rawEndpoint) : null;
  const rawSecret = optional(input.secret, "secret", 400);
  const configObj = input.config == null ? {} : object(input.config);

  if (category === "messaging" && enabled && !endpointUrl) {
    invalid("An HTTPS messaging relay/gateway endpointUrl is required when enabling messaging.");
  }

  const validatedSecret = rawSecret
    ? assertStrongConnectorSecret(rawSecret, 24, `${category} signing / API secret`)
    : null;
  // The payment connector decides which webhooks can settle invoices: changing it needs Owner step-up.
  if (category === "payment") await verifyOwnerStepUp(context, input, "provider.payment.update");

  return context.db.transaction(async () => {
    const existing = await context.db.one<ProviderConnectorRow>(
      `SELECT branch_id, category, secret_ciphertext, secret_mask, version
       FROM forge.provider_connectors WHERE branch_id=$1 AND category=$2 FOR UPDATE`,
      [b.id, category],
    );
    if (
      (category === "payment" || category === "messaging") &&
      enabled &&
      !validatedSecret &&
      !existing?.secret_ciphertext
    ) {
      invalid(`A webhook/API signing secret is required to enable ${category} integration.`);
    }

    const aad = `provider:${b.id}:${category}`;
    const ciphertext = validatedSecret
      ? encryptProviderSecret(validatedSecret, aad)
      : (existing?.secret_ciphertext ?? null);
    const mask = validatedSecret ? maskProviderSecret(validatedSecret) : (existing?.secret_mask ?? null);

    const saved = await context.db.one<ProviderConnectorRow>(
      `INSERT INTO forge.provider_connectors
         (branch_id, category, provider, endpoint_url, secret_ciphertext, secret_mask, config_json,
          enabled, last_error, version, updated_by, updated_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NULL, $9, $10, now(), now())
       ON CONFLICT (branch_id, category) DO UPDATE SET
         provider = excluded.provider,
         endpoint_url = excluded.endpoint_url,
         secret_ciphertext = excluded.secret_ciphertext,
         secret_mask = excluded.secret_mask,
         config_json = excluded.config_json,
         enabled = excluded.enabled,
         last_error = NULL,
         version = provider_connectors.version + 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at
       RETURNING branch_id, category, provider, endpoint_url, secret_mask, config_json,
         enabled, last_verified_at, last_error, version, updated_at`,
      [
        b.id,
        category,
        provider,
        endpointUrl,
        ciphertext,
        mask,
        JSON.stringify(configObj),
        enabled,
        (existing?.version ?? 0) + 1,
        actor.userId,
      ],
    );

    await audit(context, "integration.provider_updated", "branch", b.id, {
      category,
      provider,
      enabled,
      secretRotated: Boolean(rawSecret),
    });

    return { item: projectProvider(saved!) };
  });
}

async function getMemberConsent(context: Context) {
  queryKeys(context, []);
  const m = await member(context, context.params.id);
  const row = await context.db.one<{
    smsOptIn: boolean;
    whatsappOptIn: boolean;
    emailOptIn: boolean;
    updatedSource: string;
    updatedAt: Date;
  }>(
    `SELECT sms_opt_in AS "smsOptIn", whatsapp_opt_in AS "whatsappOptIn", email_opt_in AS "emailOptIn",
       updated_source AS "updatedSource", updated_at AS "updatedAt"
     FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2`,
    [m.branchId, m.id],
  );
  return (
    row ?? {
      smsOptIn: false,
      whatsappOptIn: false,
      emailOptIn: false,
      updatedSource: "default_opt_out",
      updatedAt: null,
    }
  );
}

async function updateMemberConsent(context: Context) {
  const actor = identify(context);
  const m = await member(context, context.params.id, { lock: true });
  if (m.status === "anonymized") conflict("Anonymized members cannot opt in to messaging.");
  const input = await json(context);
  const smsOptIn = input.smsOptIn === true;
  const whatsappOptIn = input.whatsappOptIn === true;
  const emailOptIn = input.emailOptIn === true;
  const source = optional(input.source, "source", 64) ?? "staff_desk";

  await context.db.rows(
    `INSERT INTO forge.messaging_consents
       (branch_id, member_id, sms_opt_in, whatsapp_opt_in, email_opt_in, updated_source, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (branch_id, member_id) DO UPDATE SET
       sms_opt_in = excluded.sms_opt_in,
       whatsapp_opt_in = excluded.whatsapp_opt_in,
       email_opt_in = excluded.email_opt_in,
       updated_source = excluded.updated_source,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    [m.branchId, m.id, smsOptIn, whatsappOptIn, emailOptIn, source, actor.userId],
  );
  await audit(context, "messaging.consent_updated", "member", m.id, {
    smsOptIn,
    whatsappOptIn,
    emailOptIn,
    source,
  });
  return { memberId: m.id, smsOptIn, whatsappOptIn, emailOptIn, updatedSource: source };
}

async function listReminders(context: Context) {
  queryKeys(context, ["status", "channel", "limit"]);
  const b = await branch(context);
  const status = optional(context.query.get("status"), "status", 32);
  const channel = optional(context.query.get("channel"), "channel", 16);
  const pageSize = limit(context, 100);

  const items = await context.db.rows(
    `SELECT r.id, r.member_id AS "memberId", m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       r.channel, r.template_key AS "templateKey", r.recipient, r.status,
       r.attempt_count AS "attemptCount", r.max_attempts AS "maxAttempts",
       r.next_attempt_at AS "nextAttemptAt", r.provider_delivery_id AS "providerDeliveryId",
       r.last_error AS "lastError", r.created_at AS "createdAt", r.sent_at AS "sentAt"
     FROM forge.reminder_jobs r
     JOIN forge.members m ON m.id = r.member_id
     WHERE r.branch_id = $1
       AND ($2::text IS NULL OR $2 = 'all' OR r.status = $2)
       AND ($3::text IS NULL OR r.channel = $3)
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT $4`,
    [b.id, status, channel, pageSize],
  );
  return { items };
}

async function enqueueReminder(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const input = await json(context);
  const memberId = string(input.memberId, "memberId", 64);
  const channel = choice(input.channel, "channel", ["sms", "whatsapp", "email"]) as "sms" | "whatsapp" | "email";
  const templateKey = string(input.templateKey, "templateKey", 64);
  const idempotencyKey = optional(input.idempotencyKey, "idempotencyKey", 128);
  const payloadObj = input.payload == null ? {} : object(input.payload);

  const m = await member(context, memberId);
  if (m.status === "anonymized") conflict("Cannot send reminders to an anonymized member.");

  const consent = await context.db.one<{
    sms_opt_in: boolean;
    whatsapp_opt_in: boolean;
    email_opt_in: boolean;
  }>(
    "SELECT sms_opt_in, whatsapp_opt_in, email_opt_in FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2",
    [b.id, m.id],
  );

  const optedIn =
    channel === "sms"
      ? Boolean(consent?.sms_opt_in)
      : channel === "whatsapp"
        ? Boolean(consent?.whatsapp_opt_in)
        : Boolean(consent?.email_opt_in);

  const recipient = channel === "email" ? (m.email ?? "") : (m.phone ?? "");
  if (!recipient) {
    invalid(`Member does not have a ${channel === "email" ? "valid email address" : "phone number"} on file.`);
  }

  const jobId = id("rem");
  const initialStatus = optedIn ? "queued" : "skipped_opt_out";
  const inserted = await context.db.one<{ id: string; status: string }>(
    `INSERT INTO forge.reminder_jobs
       (id, branch_id, member_id, channel, template_key, recipient, payload_json, status,
        last_error, idempotency_key, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, now())
     ON CONFLICT (branch_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
     RETURNING id, status`,
    [
      jobId,
      b.id,
      m.id,
      channel,
      templateKey,
      recipient,
      JSON.stringify(payloadObj),
      initialStatus,
      optedIn ? null : `Member has not opted in to ${channel} notifications.`,
      idempotencyKey,
      actor.userId,
    ],
  );

  if (!inserted) {
    // A plain body is a 200; returning a { status, body } object here would be serialized as the body itself.
    return { deduplicated: true, idempotencyKey };
  }

  await audit(context, "reminder.enqueued", "reminder_job", jobId, {
    memberId: m.id,
    channel,
    templateKey,
    status: initialStatus,
  });

  return created(context, "/integrations/reminders", { id: jobId, status: initialStatus, optedIn, recipient });
}

async function dispatchDueReminders(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "reminder-dispatch", b.id, 10, "global");

  const connector = await context.db.one<ProviderConnectorRow>(
    "SELECT * FROM forge.provider_connectors WHERE branch_id=$1 AND category='messaging'",
    [b.id],
  );
  if (!connector?.enabled || !connector.endpoint_url || !connector.secret_ciphertext) {
    throw new Problem(
      409,
      "messaging-not-configured",
      "Configure and enable an HTTPS messaging gateway in Settings -> Integrations first.",
    );
  }
  const secretKey = decryptProviderSecret(connector.secret_ciphertext, `provider:${b.id}:messaging`);
  const safeEndpoint = await assertSafeOutboundTarget(connector.endpoint_url, false);

  const dueJobs = await context.db.rows<{
    id: string;
    member_id: string;
    channel: string;
    template_key: string;
    recipient: string;
    payload_json: Record<string, unknown>;
    attempt_count: number;
    max_attempts: number;
  }>(
    `SELECT id, member_id, channel, template_key, recipient, payload_json, attempt_count, max_attempts
     FROM forge.reminder_jobs
     WHERE branch_id=$1 AND status IN ('queued','retry_scheduled') AND next_attempt_at <= now()
     ORDER BY next_attempt_at ASC
     LIMIT 25`,
    [b.id],
  );

  let sent = 0;
  let retried = 0;
  let failed = 0;

  for (const job of dueJobs) {
    const nextAttempt = job.attempt_count + 1;
    try {
      const payloadBody = JSON.stringify({
        jobId: job.id,
        channel: job.channel,
        recipient: job.recipient,
        templateKey: job.template_key,
        payload: job.payload_json,
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const hmac = createHmac("sha256", secretKey).update(`${ts}.${payloadBody}`, "utf8").digest("hex");
      const response = await fetch(safeEndpoint.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Forge-Provider": connector.provider,
          "X-Forge-Timestamp": ts,
          "X-Forge-Signature": `sha256=${hmac}`,
          Authorization: `Bearer ${secretKey}`,
        },
        body: payloadBody,
        redirect: "error",
        signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8000) : undefined,
      });

      const body = await readBoundedJsonResponse<{ deliveryId?: string; id?: string; message?: string }>(
        response,
        65_536,
      ).catch(() => ({}) as { deliveryId?: string; id?: string; message?: string });
      if (!response.ok) {
        throw new Error(body.message || `Gateway returned HTTP ${response.status}`);
      }
      const deliveryId = String(body.deliveryId ?? body.id ?? `msg_${job.id}`).slice(0, 128);
      await context.db.rows(
        `UPDATE forge.reminder_jobs
         SET status='sent', attempt_count=$2, provider_delivery_id=$3, last_error=NULL, sent_at=now()
         WHERE id=$1`,
        [job.id, nextAttempt, deliveryId],
      );
      sent += 1;
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Delivery attempt failed.";
      const msg = redactUpstreamMessage(rawMsg, [secretKey]);
      const exhausted = nextAttempt >= job.max_attempts;
      const delaySec = computeRetryBackoffSeconds(nextAttempt);
      await context.db.rows(
        `UPDATE forge.reminder_jobs
         SET status=$2, attempt_count=$3, next_attempt_at=now() + ($4 * interval '1 second'), last_error=$5
         WHERE id=$1`,
        [job.id, exhausted ? "failed" : "retry_scheduled", nextAttempt, delaySec, msg],
      );
      if (exhausted) failed += 1;
      else retried += 1;
    }
  }

  await context.db.rows(
    "UPDATE forge.provider_connectors SET last_verified_at=now() WHERE branch_id=$1 AND category='messaging'",
    [b.id],
  );
  await audit(context, "reminder.batch_dispatched", "branch", actor.branchId, {
    processed: dueJobs.length,
    sent,
    retried,
    failed,
  });

  return { processed: dueJobs.length, sent, retried, failed };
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

  const connector = await context.db.one<ProviderConnectorRow>(
    "SELECT * FROM forge.provider_connectors WHERE branch_id=$1 AND category='payment'",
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
  const externalRef = hook.paymentReference;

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

    let matchedInvoiceId: string | null = null;
    let paymentId: string | null = null;
    let status: "matched" | "unmatched" | "duplicate" = "unmatched";

    if (
      CAPTURE_EVENTS.has(eventType) &&
      hook.paymentStatus === "captured" &&
      externalRef &&
      amountMinor !== null &&
      currency &&
      (invoiceId || invoiceNumber)
    ) {
      const inv = await context.db.one<{
        id: string;
        member_id: string;
        total_minor: string;
        allocated_minor: string;
        currency: string;
        status: string;
      }>(
        `SELECT i.id, i.member_id, i.total_minor, i.currency, i.status,
           coalesce((SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.invoice_id=i.id), 0) AS allocated_minor
         FROM forge.invoices i
         WHERE i.branch_id=$1 AND (($2<>'' AND i.id=$2) OR ($2='' AND i.number=$3))
         FOR UPDATE OF i`,
        [branchId, invoiceId ?? "", invoiceNumber ?? ""],
      );
      // payment.captured and order.paid both carry the same payment: the invoice lock serializes them, so the
      // second sees the first's row and records a duplicate instead of a second payment.
      const recorded = inv
        ? await context.db.one<{ id: string }>(
            "SELECT id FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=$3",
            [branchId, PAYMENT_PROVIDER, externalRef],
          )
        : null;

      if (recorded) {
        paymentId = recorded.id;
        matchedInvoiceId = inv!.id;
        status = "duplicate";
      } else if (inv && (inv.status === "open" || inv.status === "partially_paid") && currency === inv.currency) {
        const remainingDue = BigInt(inv.total_minor) - BigInt(inv.allocated_minor);
        const payAmt = BigInt(amountMinor!);
        const allocAmt = payAmt <= remainingDue ? payAmt : remainingDue;

        if (remainingDue > 0n && allocAmt > 0n) {
          matchedInvoiceId = inv.id;
          paymentId = id("pay");
          await insert(context.db, "payments", {
            id: paymentId,
            branch_id: branchId,
            member_id: inv.member_id,
            amount_minor: amountMinor,
            currency: inv.currency,
            method: PAYMENT_PROVIDER,
            received_at: new Date(),
            external_reference: externalRef,
            recorded_by: `webhook:${activeConnector.provider}`,
            created_at: new Date(),
          });
          await insert(context.db, "payment_allocations", {
            id: id("al"),
            branch_id: branchId,
            payment_id: paymentId,
            invoice_id: inv.id,
            amount_minor: allocAmt.toString(),
            refund_id: null,
            reason: null,
            created_by: `webhook:${activeConnector.provider}`,
            created_at: new Date(),
          });
          const newTotalAlloc = BigInt(inv.allocated_minor) + allocAmt;
          const nextInvStatus = newTotalAlloc >= BigInt(inv.total_minor) ? "paid" : "partially_paid";
          await context.db.rows("UPDATE forge.invoices SET status=$2 WHERE id=$1", [inv.id, nextInvStatus]);
          status = "matched";
        }
      }
    }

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

async function listPaymentWebhooks(context: Context) {
  queryKeys(context, ["status", "limit"]);
  const b = await branch(context);
  const status = optional(context.query.get("status"), "status", 32);
  const pageSize = limit(context, 100);
  const items = await context.db.rows(
    `SELECT id, provider, external_event_id AS "externalEventId", event_type AS "eventType",
       signature_verified AS "signatureVerified", invoice_id AS "invoiceId", payment_id AS "paymentId",
       amount_minor::float8 AS "amountMinor", currency, reconciliation_status AS "reconciliationStatus",
       received_at AS "receivedAt", processed_at AS "processedAt"
     FROM forge.payment_webhook_events
     WHERE branch_id=$1 AND ($2::text IS NULL OR $2='all' OR reconciliation_status=$2)
     ORDER BY received_at DESC, id DESC
     LIMIT $3`,
    [b.id, status, pageSize],
  );
  return { items };
}

async function exportAccountingJournal(context: Context) {
  queryKeys(context, ["from", "to"]);
  const b = await branch(context);
  const actor = identify(context);
  await throttle(context, "accounting-export", actor.userId, 10, "global");
  const connector = await context.db.one<ProviderConnectorRow>(
    "SELECT provider, enabled FROM forge.provider_connectors WHERE branch_id=$1 AND category='accounting'",
    [b.id],
  );
  if (!connector?.enabled) {
    throw new Problem(
      409,
      "accounting-not-configured",
      "Enable an accounting export profile (e.g. tally_gst, zoho_books, xero_csv) in Settings -> Integrations first.",
    );
  }

  const today = gymDay(b.timeZone);
  const fromDay = context.query.get("from") ? day(context.query.get("from"), "from") : `${today.slice(0, 7)}-01`;
  const toDay = context.query.get("to") ? day(context.query.get("to"), "to") : today;
  if (toDay < fromDay) invalid("to date cannot precede from date.");
  if ((Date.parse(toDay) - Date.parse(fromDay)) / 86_400_000 > 366) {
    invalid("Accounting export window cannot exceed 366 days per download.");
  }

  const entries = await context.db.rows<{
    entryDate: string;
    entryType: string;
    reference: string;
    party: string;
    amountMinor: string;
    currency: string;
    methodOrCategory: string;
  }>(
    `SELECT to_char(p.received_at AT TIME ZONE $4, 'YYYY-MM-DD') AS "entryDate",
       'RECEIPT' AS "entryType",
       coalesce(p.external_reference, p.id) AS reference,
       coalesce(m.member_code, p.member_id) AS party,
       p.amount_minor::text AS "amountMinor",
       p.currency,
       p.method AS "methodOrCategory"
     FROM forge.payments p
     LEFT JOIN forge.members m ON m.id = p.member_id
     WHERE p.branch_id=$1
       AND (p.received_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
     UNION ALL
     SELECT e.expense_date::text AS "entryDate",
       'EXPENSE' AS "entryType",
       coalesce(e.reference, e.id) AS reference,
       e.supplier AS party,
       e.amount_minor::text AS "amountMinor",
       e.currency,
       e.category AS "methodOrCategory"
     FROM forge.expenses e
     WHERE e.branch_id=$1 AND e.expense_date BETWEEN $2::date AND $3::date
     ORDER BY 1 ASC, 2 ASC`,
    [b.id, fromDay, toDay, b.timeZone],
  );

  await audit(context, "accounting.journal_exported", "branch", actor.branchId, {
    profile: connector.provider,
    fromDay,
    toDay,
    rowCount: entries.length,
  });

  function* csvRows() {
    yield ["Profile", "Date", "VoucherType", "Reference", "Party", "AmountMinor", "Currency", "AccountCategory"];
    for (const row of entries) {
      yield [
        connector!.provider,
        row.entryDate,
        row.entryType,
        row.reference,
        row.party,
        row.amountMinor,
        row.currency,
        row.methodOrCategory,
      ];
    }
  }

  return csvDownload(context, `forge-accounting-${connector.provider}-${fromDay}-to-${toDay}.csv`, csvRows());
}

export const integrationRoutes: Route[] = [
  { method: "GET", path: "/integrations/providers", access: management, handler: listProviders },
  { method: "PUT", path: "/integrations/providers/{category}", access: owners, handler: upsertProvider },
  { method: "GET", path: "/members/{id}/messaging-consent", access: staff, handler: getMemberConsent },
  { method: "PUT", path: "/members/{id}/messaging-consent", access: desk, handler: updateMemberConsent },
  { method: "GET", path: "/integrations/reminders", access: desk, handler: listReminders },
  { method: "POST", path: "/integrations/reminders", access: desk, handler: enqueueReminder },
  { method: "POST", path: "/integrations/reminders/dispatch", access: management, handler: dispatchDueReminders },
  { method: "POST", path: "/webhooks/payments/{branchId}", access: "public", handler: receivePaymentWebhook },
  { method: "GET", path: "/integrations/payments/webhooks", access: management, handler: listPaymentWebhooks },
  { method: "GET", path: "/integrations/accounting/export", access: owners, handler: exportAccountingJournal },
];
