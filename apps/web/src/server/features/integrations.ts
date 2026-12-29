import { createHmac } from "node:crypto";
import { branch } from "../services/branches";
import { desk, management, owners } from "../domain/access";
import { created, identify, type Context, type Route } from "../api/context";
import { choice, json, limit, object, optional, queryKeys, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { conflict, invalid, Problem } from "../domain/problem";
import { id } from "../platform/crypto";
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
} from "../platform/provider-crypto";
import { audit, type AuditActor } from "../services/audit";
import { verifyKeys, type RazorpayKeys } from "../platform/razorpay";
import { throttle } from "./identity/credentials";
import { member } from "../services/member-records";
import { verifyOwnerStepUp } from "./identity/mfa";
import { PAYMENT_PROVIDER, paymentKeyAad } from "../services/payment-provider";
import { requireOnlinePayments } from "./online-payments";

const CATEGORIES = ["payment", "messaging"] as const;
type ProviderCategory = (typeof CATEGORIES)[number];

interface ProviderConnectorRow {
  branch_id: string;
  category: ProviderCategory;
  provider: string;
  endpoint_url: string | null;
  secret_ciphertext: string | null;
  secret_mask: string | null;
  api_key_id: string | null;
  api_key_ciphertext: string | null;
  api_key_mask: string | null;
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
    keyId: row.api_key_id,
    keySecretMask: row.api_key_mask,
    config: row.config_json ?? {},
    enabled: row.enabled,
    lastVerifiedAt: row.last_verified_at,
    lastError: row.last_error,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

/** The Pay now keys, or null on a database still waiting for 20261223090000_online_payments.sql. */
const KEY_COLUMNS = `to_jsonb(c)->>'api_key_id' AS api_key_id, to_jsonb(c)->>'api_key_ciphertext' AS api_key_ciphertext,
  to_jsonb(c)->>'api_key_mask' AS api_key_mask`;

/** Keyset of both lists: newest first (created or received), then id. */
type NewestFirst = { at: string; id: string };

/**
 * The connectors with the first page of reminder messages and of payment callbacks, for the one screen that shows all
 * three. Asked with `remindersCursor` or `eventsCursor` it continues that list; the parts not asked for are empty.
 */
async function listProviders(context: Context) {
  queryKeys(context, ["remindersCursor", "eventsCursor", "limit"]);
  const b = await branch(context);
  const pageSize = limit(context, 25);
  const remindersFilter = JSON.stringify(["reminders"]);
  const eventsFilter = JSON.stringify(["payment-events"]);
  const afterReminder = decodeKeysetCursor<NewestFirst>(context, remindersFilter, "remindersCursor");
  const afterEvent = decodeKeysetCursor<NewestFirst>(context, eventsFilter, "eventsCursor");
  const firstPage = !afterReminder && !afterEvent;
  const reminders = finalizeKeysetPage(
    firstPage || afterReminder ? await newestReminders(context, b.id, afterReminder, pageSize + 1) : [],
    pageSize,
    context,
    remindersFilter,
    (row) => ({ at: row.createdAt.toISOString(), id: row.id }),
  );
  const events = finalizeKeysetPage(
    firstPage || afterEvent ? await newestPaymentEvents(context, b.id, afterEvent, pageSize + 1) : [],
    pageSize,
    context,
    eventsFilter,
    (row) => ({ at: row.receivedAt.toISOString(), id: row.id }),
  );
  const rest = {
    reminders: reminders.items,
    paymentEvents: events.items,
    nextRemindersCursor: reminders.nextCursor,
    nextEventsCursor: events.nextCursor,
  };
  if (!firstPage) return { items: [], ...rest };
  const rows = await context.db.rows<ProviderConnectorRow>(
    `SELECT branch_id, category, provider, endpoint_url, secret_mask, ${KEY_COLUMNS}, config_json, enabled,
       last_verified_at, last_error, version, updated_at
     FROM forge.provider_connectors c WHERE branch_id=$1 AND category IN ('payment','messaging') ORDER BY category`,
    [b.id],
  );
  return { items: rows.map(projectProvider), ...rest };
}

const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Messaging `config.sendFrom`/`config.sendTo` ("HH:MM", branch time): when the timer may send (scheduled-jobs.ts).
 * Neither means any time; a start after the end runs past midnight.
 */
function checkSendingHours({ sendFrom, sendTo }: Record<string, unknown>) {
  if (sendFrom == null && sendTo == null) return;
  if (typeof sendFrom !== "string" || typeof sendTo !== "string") invalid("Enter both a start and an end time.");
  if (!TIME_OF_DAY.test(sendFrom) || !TIME_OF_DAY.test(sendTo)) invalid("Enter sending times as HH:MM, such as 09:00.");
  if (sendFrom === sendTo) invalid("The start and end of the sending hours must differ.");
}

/** The Razorpay API keys in a PUT body; null when they are left out, which keeps the stored ones. */
function apiKeys(input: Record<string, unknown>): RazorpayKeys | null {
  const keyId = optional(input.keyId, "keyId", 64);
  const keySecret = optional(input.keySecret, "keySecret", 128);
  if (!keyId && !keySecret) return null;
  if (!keyId || !/^rzp_[a-z]+_[A-Za-z0-9]{6,48}$/.test(keyId)) {
    invalid("Enter the Razorpay Key ID. It starts with rzp_live_ or rzp_test_.");
  }
  if (!keySecret) invalid("Enter the Razorpay Key Secret that belongs to this Key ID.");
  return { keyId, keySecret: assertStrongConnectorSecret(keySecret, 16, "Razorpay Key Secret") };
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
  const newKeys = category === "payment" ? apiKeys(input) : null;

  if (category === "messaging") checkSendingHours(configObj);
  if (category === "messaging" && enabled && !endpointUrl) {
    invalid("An HTTPS messaging relay/gateway endpointUrl is required when enabling messaging.");
  }

  const validatedSecret = rawSecret
    ? assertStrongConnectorSecret(rawSecret, 24, `${category} signing / API secret`)
    : null;
  // The payment connector decides which webhooks can settle invoices: changing it needs Owner step-up.
  if (category === "payment") await verifyOwnerStepUp(context, input, "provider.payment.update");
  // Wrong keys are refused here, not discovered at the desk with a member waiting to pay.
  if (newKeys) {
    await requireOnlinePayments(context);
    await verifyKeys(newKeys);
  }

  return context.db.transaction(async () => {
    const existing = await context.db.one<ProviderConnectorRow>(
      `SELECT branch_id, category, endpoint_url, secret_ciphertext, secret_mask, ${KEY_COLUMNS}, version
       FROM forge.provider_connectors c WHERE branch_id=$1 AND category=$2 FOR UPDATE`,
      [b.id, category],
    );
    if (
      (category === "payment" || category === "messaging") &&
      enabled &&
      !validatedSecret &&
      !existing?.secret_ciphertext &&
      !newKeys &&
      !existing?.api_key_ciphertext
    ) {
      invalid(`A webhook/API signing secret is required to enable ${category} integration.`);
    }
    // The gateway receives the secret with every message, so a stored one never follows the address to another host.
    if (
      category === "messaging" &&
      endpointUrl &&
      !validatedSecret &&
      existing?.secret_ciphertext &&
      (!existing.endpoint_url || new URL(existing.endpoint_url).origin !== new URL(endpointUrl).origin)
    ) {
      invalid("Enter the API secret again when you change the gateway address.");
    }

    const aad = `provider:${b.id}:${category}`;
    const ciphertext = validatedSecret
      ? encryptProviderSecret(validatedSecret, aad)
      : (existing?.secret_ciphertext ?? null);
    const mask = validatedSecret ? maskProviderSecret(validatedSecret) : (existing?.secret_mask ?? null);

    // The key columns are written only with new keys; otherwise the stored ones stay as they are.
    const saved = await context.db.one<ProviderConnectorRow>(
      `INSERT INTO forge.provider_connectors AS c
         (branch_id, category, provider, endpoint_url, secret_ciphertext, secret_mask, config_json,
          enabled, last_error, version, updated_by, updated_at, created_at
          ${newKeys ? ", api_key_id, api_key_ciphertext, api_key_mask, last_verified_at" : ""})
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NULL, $9, $10, now(), now()
          ${newKeys ? ", $11, $12, $13, now()" : ""})
       ON CONFLICT (branch_id, category) DO UPDATE SET
         provider = excluded.provider,
         endpoint_url = excluded.endpoint_url,
         secret_ciphertext = excluded.secret_ciphertext,
         secret_mask = excluded.secret_mask,
         config_json = excluded.config_json,
         enabled = excluded.enabled,
         -- Keys are checked with Razorpay just before; a new address, secret or provider has not been verified yet.
         last_verified_at = CASE WHEN excluded.last_verified_at IS NOT NULL THEN excluded.last_verified_at
           WHEN c.provider = excluded.provider
             AND c.endpoint_url IS NOT DISTINCT FROM excluded.endpoint_url
             AND c.secret_ciphertext IS NOT DISTINCT FROM excluded.secret_ciphertext
           THEN c.last_verified_at END,
         last_error = NULL,
         version = c.version + 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at
         ${newKeys ? ", api_key_id = excluded.api_key_id, api_key_ciphertext = excluded.api_key_ciphertext, api_key_mask = excluded.api_key_mask" : ""}
       RETURNING branch_id, category, provider, endpoint_url, secret_mask, ${KEY_COLUMNS}, config_json,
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
        ...(newKeys
          ? [
              newKeys.keyId,
              encryptProviderSecret(newKeys.keySecret, paymentKeyAad(b.id)),
              maskProviderSecret(newKeys.keySecret),
            ]
          : []),
      ],
    );

    await audit(context, "integration.provider_updated", "branch", b.id, {
      category,
      provider,
      enabled,
      secretRotated: Boolean(rawSecret),
      ...(category === "payment" ? { keysRotated: Boolean(newKeys) } : {}),
    });

    return { item: projectProvider(saved!) };
  });
}

async function updateMemberConsent(context: Context) {
  const actor = identify(context);
  const known = await member(context, context.params.id);
  if (known.status === "anonymized") conflict("Anonymized members cannot opt in to messaging.");
  const input = await json(context);
  const smsOptIn = input.smsOptIn === true;
  const whatsappOptIn = input.whatsappOptIn === true;
  const emailOptIn = input.emailOptIn === true;
  const source = optional(input.source, "source", 64) ?? "staff_desk";

  return context.db.transaction(async () => {
    const m = await member(context, known.id, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized members cannot opt in to messaging.");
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
  });
}

function newestReminders(context: Context, branchId: string, after: NewestFirst | null, take: number) {
  return context.db.rows<{ id: string; createdAt: Date }>(
    `SELECT r.id, r.member_id AS "memberId", m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       r.channel, r.template_key AS "templateKey", r.recipient, r.status,
       r.attempt_count AS "attemptCount", r.max_attempts AS "maxAttempts",
       r.next_attempt_at AS "nextAttemptAt", r.provider_delivery_id AS "providerDeliveryId",
       r.last_error AS "lastError", r.created_at AS "createdAt", r.sent_at AS "sentAt"
     FROM forge.reminder_jobs r
     JOIN forge.members m ON m.id = r.member_id
     WHERE r.branch_id = $1
       AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC'), r.id) < ($2::timestamptz AT TIME ZONE 'UTC', $3::text))
     ORDER BY date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC') DESC, r.id DESC
     LIMIT $4`,
    [branchId, after?.at ?? null, after?.id ?? null, take],
  );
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
  return context.db.transaction(async () => {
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
  });
}

async function dispatchDueReminders(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "reminder-dispatch", b.id, 10, "global");
  const result = await sendDueMessages(context, b.id, actor);
  if (!result) {
    throw new Problem(
      409,
      "messaging-not-configured",
      "Configure and enable an HTTPS messaging gateway in Settings -> Integrations first.",
    );
  }
  return result;
}

interface OutgoingMessage {
  jobId: string;
  channel: string;
  recipient: string;
  templateKey: string;
  payload: Record<string, unknown>;
}

/** The branch's switched-on messaging gateway, ready to use, or null. */
async function messagingGateway(context: Context, branchId: string) {
  const connector = await context.db.one<ProviderConnectorRow>(
    "SELECT * FROM forge.provider_connectors WHERE branch_id=$1 AND category='messaging'",
    [branchId],
  );
  if (!connector?.enabled || !connector.endpoint_url || !connector.secret_ciphertext) return null;
  const secretKey = decryptProviderSecret(connector.secret_ciphertext, `provider:${branchId}:messaging`);
  const endpoint = (await assertSafeOutboundTarget(connector.endpoint_url, false)).toString();
  return { provider: connector.provider, secretKey, endpoint };
}
type Gateway = NonNullable<Awaited<ReturnType<typeof messagingGateway>>>;

/** Hands one message to the gateway. `onAnswer` runs as soon as it has answered, whatever it said. */
async function handOver(gateway: Gateway, message: OutgoingMessage, onAnswer = () => {}): Promise<string> {
  const { provider, secretKey, endpoint } = gateway;
  const { jobId, channel, recipient, templateKey, payload } = message;
  const body = JSON.stringify({ jobId, channel, recipient, templateKey, payload });
  const ts = String(Math.floor(Date.now() / 1000));
  const hmac = createHmac("sha256", secretKey).update(`${ts}.${body}`, "utf8").digest("hex");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Forge-Provider": provider,
      "X-Forge-Timestamp": ts,
      "X-Forge-Signature": `sha256=${hmac}`,
      Authorization: `Bearer ${secretKey}`,
    },
    body,
    redirect: "error",
    signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8000) : undefined,
  });
  onAnswer();
  type Answer = { deliveryId?: string; id?: string; message?: string };
  const answer = await readBoundedJsonResponse<Answer>(response, 65_536).catch((): Answer => ({}));
  if (!response.ok) throw new Error(answer.message || `Gateway returned HTTP ${response.status}`);
  return String(answer.deliveryId ?? answer.id ?? `msg_${jobId}`).slice(0, 128);
}

/**
 * Sends one email at once through the branch's gateway, for a message that must not be stored: an invitation holds a
 * secret. False when there is no gateway or it did not take the message, so that the page can say so.
 */
export async function emailNow(
  context: Context,
  branchId: string,
  message: Pick<OutgoingMessage, "recipient" | "templateKey" | "payload">,
): Promise<boolean> {
  try {
    const gateway = await messagingGateway(context, branchId);
    if (!gateway) return false;
    await handOver(gateway, { ...message, jobId: id("msg"), channel: "email" });
    return true;
  } catch {
    return false;
  }
}

/** No message is started after this, so a gateway that is slow but answers cannot take a whole run for itself. */
const SENDING_BUDGET_MS = 60_000;

/**
 * Sends one branch's due messages (25 per pass): the desk's button and the scheduled job (scheduled-jobs.ts) share it.
 * `maxAgeHours` leaves messages queued longer ago for a person to send. `accountsOnly` leaves members in peace outside the
 * branch's sending hours. Null when no gateway is switched on.
 * A gateway that cannot be reached stops the pass: the message it happened to counts as tried, and the others are due
 * again at once, untouched.
 */
export async function sendDueMessages(
  context: Context,
  branchId: string,
  actor: AuditActor,
  maxAgeHours: number | null = null,
  accountsOnly = false,
) {
  const gateway = await messagingGateway(context, branchId);
  if (!gateway) return null;
  const { secretKey } = gateway;

  // Consent is checked again at sending time: a member may have opted out after the message was queued.
  const skipped = (
    await context.db.rows(
      `UPDATE forge.reminder_jobs r
       SET status='skipped_opt_out', last_error='Member has not opted in to '||r.channel||' notifications.'
       WHERE r.branch_id=$1 AND r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
         AND r.member_id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM forge.messaging_consents c
           WHERE c.branch_id=r.branch_id AND c.member_id=r.member_id
             AND CASE r.channel WHEN 'sms' THEN c.sms_opt_in WHEN 'whatsapp' THEN c.whatsapp_opt_in ELSE c.email_opt_in END)
       RETURNING r.id`,
      [branchId],
    )
  ).length;

  const dueJobs = await context.db.rows<{
    id: string;
    channel: string;
    template_key: string;
    recipient: string;
    payload_json: Record<string, unknown>;
    attempt_count: number;
    max_attempts: number;
  }>(
    // Claims the jobs for ten minutes, so two runs at once never send the same one; a run that dies leaves them due
    // again after that.
    // A message about an account is news for a day; after that nobody is served by it.
    `WITH due AS (
       SELECT id, next_attempt_at FROM forge.reminder_jobs
       WHERE branch_id=$1 AND status IN ('queued','retry_scheduled') AND next_attempt_at <= now()
         AND ($2::int IS NULL OR created_at > now() - make_interval(hours => $2::int))
         AND (member_id IS NOT NULL OR created_at > now() - interval '24 hours')
         AND (NOT $3::bool OR member_id IS NULL)
       ORDER BY next_attempt_at ASC
       LIMIT 25
       FOR UPDATE SKIP LOCKED
     ), claimed AS (
       UPDATE forge.reminder_jobs r SET next_attempt_at=now() + interval '10 minutes'
       FROM due WHERE r.id=due.id
       RETURNING r.id, r.channel, r.template_key, r.recipient, r.payload_json, r.attempt_count, r.max_attempts,
         due.next_attempt_at AS due_at
     )
     SELECT id, channel, template_key, recipient, payload_json, attempt_count, max_attempts
     FROM claimed ORDER BY due_at, id`,
    [branchId, maxAgeHours, accountsOnly],
  );

  let sent = 0;
  let retried = 0;
  let failed = 0;
  let lastError: string | null = null;
  const stopAt = Date.now() + SENDING_BUDGET_MS;

  for (const [index, job] of dueJobs.entries()) {
    const nextAttempt = job.attempt_count + 1;
    let answered = false;
    try {
      const deliveryId = await handOver(
        gateway,
        {
          jobId: job.id,
          channel: job.channel,
          recipient: job.recipient,
          templateKey: job.template_key,
          payload: job.payload_json,
        },
        () => (answered = true),
      );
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
      lastError = msg;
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
    const left = dueJobs.slice(index + 1);
    if (left.length > 0 && (!answered || Date.now() >= stopAt)) {
      await context.db.rows(
        "UPDATE forge.reminder_jobs SET next_attempt_at=now() WHERE id=ANY($1::text[]) AND status IN ('queued','retry_scheduled')",
        [left.map((unsent) => unsent.id)],
      );
      break;
    }
  }
  const processed = sent + retried + failed;

  // One accepted message proves the gateway works; when none was accepted the connection shows why.
  if (sent > 0)
    await context.db.rows(
      "UPDATE forge.provider_connectors SET last_verified_at=now(), last_error=NULL WHERE branch_id=$1 AND category='messaging'",
      [branchId],
    );
  else if (lastError !== null)
    await context.db.rows(
      "UPDATE forge.provider_connectors SET last_error=$2 WHERE branch_id=$1 AND category='messaging'",
      [branchId, lastError],
    );
  await audit(
    context,
    "reminder.batch_dispatched",
    "branch",
    branchId,
    { processed, sent, retried, failed, skipped },
    actor,
  );

  return { processed, sent, retried, failed, skipped };
}

function newestPaymentEvents(context: Context, branchId: string, after: NewestFirst | null, take: number) {
  return context.db.rows<{ id: string; receivedAt: Date }>(
    `SELECT id, provider, external_event_id AS "externalEventId", event_type AS "eventType",
       signature_verified AS "signatureVerified", invoice_id AS "invoiceId", payment_id AS "paymentId",
       amount_minor::float8 AS "amountMinor", currency, reconciliation_status AS "reconciliationStatus",
       received_at AS "receivedAt", processed_at AS "processedAt"
     FROM forge.payment_webhook_events
     WHERE branch_id=$1
       AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', received_at), id) < ($2::timestamptz, $3::text))
     ORDER BY date_trunc('milliseconds', received_at) DESC, id DESC
     LIMIT $4`,
    [branchId, after?.at ?? null, after?.id ?? null, take],
  );
}

export const integrationRoutes: Route[] = [
  { method: "GET", path: "/integrations/providers", access: management, handler: listProviders },
  { method: "PUT", path: "/integrations/providers/{category}", access: owners, handler: upsertProvider },
  { method: "PUT", path: "/members/{id}/messaging-consent", access: desk, handler: updateMemberConsent },
  { method: "POST", path: "/integrations/reminders", access: desk, handler: enqueueReminder },
  { method: "POST", path: "/integrations/reminders/dispatch", access: management, handler: dispatchDueReminders },
];
