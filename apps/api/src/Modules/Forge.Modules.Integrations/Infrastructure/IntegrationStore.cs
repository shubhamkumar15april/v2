using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Integrations.Application;
using NodaTime;

namespace Forge.Modules.Integrations.Infrastructure;

/// <summary>SQL from integrations.ts with explicit parameter casts.</summary>
internal sealed class IntegrationStore(ISqlExecutor sql) : IIntegrationStore
{
    private const string ProviderColumns =
        "category, provider, endpoint_url, secret_mask, config_json::text, enabled, last_verified_at, last_error, version, updated_at, api_key_id, api_key_mask";

    public Task<IReadOnlyList<ProviderRow>> ProvidersAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {ProviderColumns} FROM forge.provider_connectors WHERE branch_id=$1 AND category IN ('payment','messaging') ORDER BY category",
            [branchId],
            ReadProvider,
            cancellationToken);

    public Task<ProviderSecretRow?> ProviderAsync(string branchId, string category, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT provider, endpoint_url, secret_ciphertext, secret_mask, enabled, version, api_key_id, api_key_ciphertext, api_key_mask"
            + " FROM forge.provider_connectors WHERE branch_id=$1 AND category=$2"
            + (forUpdate ? " FOR UPDATE" : string.Empty),
            [branchId, category],
            row => new ProviderSecretRow(
                row.GetString(0), Text(row, 1), Text(row, 2), Text(row, 3), row.GetBoolean(4), row.GetInt32(5), Text(row, 6), Text(row, 7), Text(row, 8)),
            cancellationToken);

    public async Task<ProviderRow> UpsertProviderAsync(ProviderWrite write, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            $"""
            INSERT INTO forge.provider_connectors
              (branch_id, category, provider, endpoint_url, secret_ciphertext, secret_mask, config_json,
               enabled, last_error, version, updated_by, updated_at, created_at,
               api_key_id, api_key_ciphertext, api_key_mask, last_verified_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NULL, $9::int, $10, now(), now(),
               $11, $12, $13, CASE WHEN $14::bool THEN now() END)
            ON CONFLICT (branch_id, category) DO UPDATE SET
              provider = excluded.provider,
              endpoint_url = excluded.endpoint_url,
              secret_ciphertext = excluded.secret_ciphertext,
              secret_mask = excluded.secret_mask,
              config_json = excluded.config_json,
              enabled = excluded.enabled,
              last_verified_at = CASE WHEN excluded.last_verified_at IS NOT NULL THEN excluded.last_verified_at
                WHEN provider_connectors.provider = excluded.provider
                AND provider_connectors.endpoint_url IS NOT DISTINCT FROM excluded.endpoint_url
                AND provider_connectors.secret_ciphertext IS NOT DISTINCT FROM excluded.secret_ciphertext
                THEN provider_connectors.last_verified_at END,
              last_error = NULL,
              version = provider_connectors.version + 1,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at,
              api_key_id = excluded.api_key_id,
              api_key_ciphertext = excluded.api_key_ciphertext,
              api_key_mask = excluded.api_key_mask
            RETURNING {ProviderColumns}
            """,
            [write.BranchId, write.Category, write.Provider, write.EndpointUrl, write.SecretCiphertext, write.SecretMask, write.ConfigJson,
             write.Enabled, write.Version, write.UpdatedBy, write.ApiKeyId, write.ApiKeyCiphertext, write.ApiKeyMask, write.KeysVerified],
            ReadProvider,
            cancellationToken).ConfigureAwait(false))!;

    public Task TouchProviderAsync(string branchId, string category, bool clearError, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.provider_connectors SET last_verified_at=now()" + (clearError ? ", last_error=NULL" : string.Empty)
            + " WHERE branch_id=$1 AND category=$2",
            [branchId, category],
            cancellationToken);

    public Task ProviderFailedAsync(string branchId, string category, string reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.provider_connectors SET last_error=$3 WHERE branch_id=$1 AND category=$2",
            [branchId, category, reason],
            cancellationToken);

    public async Task<int> SkipOptedOutRemindersAsync(string branchId, CancellationToken cancellationToken) =>
        (await sql.QueryAsync(
            """
            UPDATE forge.reminder_jobs r
            SET status='skipped_opt_out', last_error='Member has not opted in to '||r.channel||' notifications.'
            WHERE r.branch_id=$1 AND r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
              AND NOT EXISTS (
                SELECT 1 FROM forge.messaging_consents c
                WHERE c.branch_id=r.branch_id AND c.member_id=r.member_id
                  AND CASE r.channel WHEN 'sms' THEN c.sms_opt_in WHEN 'whatsapp' THEN c.whatsapp_opt_in ELSE c.email_opt_in END)
            RETURNING r.id
            """,
            [branchId],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false)).Count;

    public Task<ConsentRow?> ConsentAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT sms_opt_in, whatsapp_opt_in, email_opt_in, updated_source, updated_at
            FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2
            """,
            [branchId, memberId],
            row => new ConsentRow(row.GetBoolean(0), row.GetBoolean(1), row.GetBoolean(2), row.GetString(3), row.GetFieldValue<Instant>(4)),
            cancellationToken);

    public Task UpsertConsentAsync(
        string branchId, string memberId, bool sms, bool whatsapp, bool email, string source, string userId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.messaging_consents
              (branch_id, member_id, sms_opt_in, whatsapp_opt_in, email_opt_in, updated_source, updated_by, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, now())
            ON CONFLICT (branch_id, member_id) DO UPDATE SET
              sms_opt_in = excluded.sms_opt_in,
              whatsapp_opt_in = excluded.whatsapp_opt_in,
              email_opt_in = excluded.email_opt_in,
              updated_source = excluded.updated_source,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at
            """,
            [branchId, memberId, sms, whatsapp, email, source, userId],
            cancellationToken);

    public Task<IReadOnlyList<ReminderItem>> RemindersAsync(string branchId, NewestFirstCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT r.id, r.member_id, m.member_code, trim(m.first_name || ' ' || m.last_name),
              r.channel, r.template_key, r.recipient, r.status, r.attempt_count, r.max_attempts,
              r.next_attempt_at, r.provider_delivery_id, r.last_error, r.created_at, r.sent_at
            FROM forge.reminder_jobs r
            JOIN forge.members m ON m.id = r.member_id
            WHERE r.branch_id = $1
              AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC'), r.id) < ($2::timestamptz AT TIME ZONE 'UTC', $3::text))
            ORDER BY date_trunc('milliseconds', r.created_at AT TIME ZONE 'UTC') DESC, r.id DESC
            LIMIT $4::int
            """,
            [branchId, after?.At, after?.Id, take],
            row => new ReminderItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetString(5), row.GetString(6),
                row.GetString(7), row.GetInt32(8), row.GetInt32(9), Forge.Application.Common.JsTimestamp.Format(row.GetFieldValue<Instant>(10)),
                Text(row, 11), Text(row, 12), Forge.Application.Common.JsTimestamp.Format(row.GetFieldValue<Instant>(13)),
                Forge.Application.Common.JsTimestamp.Format(OptionalInstant(row, 14))),
            cancellationToken);

    public async Task<bool> InsertReminderAsync(ReminderWrite write, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            INSERT INTO forge.reminder_jobs
              (id, branch_id, member_id, channel, template_key, recipient, payload_json, status,
               last_error, idempotency_key, created_by, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, now())
            ON CONFLICT (branch_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
            RETURNING id
            """,
            [write.Id, write.BranchId, write.MemberId, write.Channel, write.TemplateKey, write.Recipient, write.PayloadJson, write.Status,
             write.LastError, write.IdempotencyKey, write.CreatedBy],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;

    /// <summary>
    /// Claims the due reminders for ten minutes, so two runs at once never send the same one; a run that dies leaves them
    /// due again after that.
    /// </summary>
    public Task<IReadOnlyList<DueReminder>> DueRemindersAsync(string branchId, int? maxAgeHours, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            WITH due AS (
              SELECT id, next_attempt_at FROM forge.reminder_jobs
              WHERE branch_id=$1 AND status IN ('queued','retry_scheduled') AND next_attempt_at <= now()
                AND ($2::int IS NULL OR created_at > now() - make_interval(hours => $2::int))
              ORDER BY next_attempt_at ASC
              LIMIT 25
              FOR UPDATE SKIP LOCKED
            ), claimed AS (
              UPDATE forge.reminder_jobs r SET next_attempt_at=now() + interval '10 minutes'
              FROM due WHERE r.id=due.id
              RETURNING r.id, r.channel, r.template_key, r.recipient, r.payload_json::text AS payload, r.attempt_count, r.max_attempts,
                due.next_attempt_at AS due_at
            )
            SELECT id, channel, template_key, recipient, payload, attempt_count, max_attempts FROM claimed ORDER BY due_at, id
            """,
            [branchId, maxAgeHours],
            row => new DueReminder(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetInt32(6)),
            cancellationToken);

    public Task<IReadOnlyList<string>> BranchesWithDueRemindersAsync(int maxAgeHours, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT DISTINCT r.branch_id
            FROM forge.reminder_jobs r
            JOIN forge.provider_connectors p ON p.branch_id = r.branch_id AND p.category = 'messaging' AND p.enabled
            JOIN forge.branches b ON b.id = r.branch_id
            WHERE r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
              AND r.created_at > now() - make_interval(hours => $1::int)
              AND (p.config_json->>'sendFrom' IS NULL OR p.config_json->>'sendTo' IS NULL
                OR CASE WHEN p.config_json->>'sendFrom' < p.config_json->>'sendTo'
                  THEN to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') >= p.config_json->>'sendFrom'
                   AND to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') < p.config_json->>'sendTo'
                  ELSE to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') >= p.config_json->>'sendFrom'
                    OR to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') < p.config_json->>'sendTo' END)
            ORDER BY r.branch_id
            """,
            [maxAgeHours],
            row => row.GetString(0),
            cancellationToken);

    public Task MarkReminderSentAsync(string id, int attempt, string deliveryId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.reminder_jobs
            SET status='sent', attempt_count=$2::int, provider_delivery_id=$3, last_error=NULL, sent_at=now()
            WHERE id=$1
            """,
            [id, attempt, deliveryId],
            cancellationToken);

    public Task MarkReminderFailedAsync(string id, string status, int attempt, int delaySeconds, string lastError, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.reminder_jobs
            SET status=$2, attempt_count=$3::int, next_attempt_at=now() + ($4::int * interval '1 second'), last_error=$5
            WHERE id=$1
            """,
            [id, status, attempt, delaySeconds, lastError],
            cancellationToken);

    public Task ReleaseRemindersAsync(IReadOnlyList<string> ids, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.reminder_jobs SET next_attempt_at=now() WHERE id=ANY($1::text[]) AND status IN ('queued','retry_scheduled')",
            [ids.ToArray()],
            cancellationToken);

    public async Task<bool> InsertWebhookEventAsync(WebhookEventWrite write, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            INSERT INTO forge.payment_webhook_events
              (id, branch_id, provider, external_event_id, event_type, signature_verified,
               invoice_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at)
            VALUES ($1, $2, $3, $4, $5, true, $6, $7::bigint, $8, 'pending', $9::jsonb, now())
            ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING
            RETURNING id
            """,
            [write.Id, write.BranchId, write.Provider, write.ExternalEventId, write.EventType, write.InvoiceId, write.AmountMinor, write.Currency,
             write.PayloadSummaryJson],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;

    /// <summary>
    /// Locks, then reads: totals read after the lock count a payment the desk recorded a moment ago. The member is locked
    /// before the invoice, as the desk does: saving the payment touches the member too, and the other order could leave
    /// the desk and this waiting for each other.
    /// </summary>
    public async Task<WebhookInvoice?> LockInvoiceAsync(string branchId, string invoiceId, string invoiceNumber, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
            """
            SELECT m.id FROM forge.members m WHERE m.branch_id=$1 AND m.id=(SELECT member_id FROM forge.invoices
              WHERE branch_id=$1 AND (($2<>'' AND id=$2) OR ($2='' AND number=$3))) FOR KEY SHARE
            """,
            [branchId, invoiceId, invoiceNumber],
            cancellationToken).ConfigureAwait(false);
        var id = await sql.QuerySingleAsync(
            """
            SELECT id FROM forge.invoices
            WHERE branch_id=$1 AND (($2<>'' AND id=$2) OR ($2='' AND number=$3)) FOR UPDATE
            """,
            [branchId, invoiceId, invoiceNumber],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false);
        return id is null ? null : await sql.QuerySingleAsync(
            """
            SELECT i.id, i.member_id, i.total_minor, i.currency, i.status,
              coalesce((SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.invoice_id=i.id), 0)::bigint AS allocated_minor
            FROM forge.invoices i
            WHERE i.branch_id=$1 AND i.id=$2
            """,
            [branchId, id],
            row => new WebhookInvoice(row.GetString(0), row.GetString(1), row.GetInt64(2), row.GetInt64(5), row.GetString(3), row.GetString(4)),
            cancellationToken).ConfigureAwait(false);
    }

    public Task<string?> RecordedPaymentAsync(string branchId, string method, string externalReference, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=$3",
            [branchId, method, externalReference],
            row => row.GetString(0),
            cancellationToken);

    public async Task InsertWebhookPaymentAsync(
        string paymentId, string allocationId, string branchId, WebhookInvoice invoice, long amountMinor, long allocatedMinor, string method,
        string? externalReference, string recordedBy, Instant now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(invoice);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.payments (id, branch_id, member_id, amount_minor, currency, method, received_at, external_reference, recorded_by, created_at)
            VALUES ($1, $2, $3, $4::bigint, $5, $6, $7::timestamptz, $8, $9, $7::timestamptz)
            """,
            [paymentId, branchId, invoice.MemberId, amountMinor, invoice.Currency, method, now, externalReference, recordedBy],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.payment_allocations (id, branch_id, payment_id, invoice_id, amount_minor, refund_id, reason, created_by, created_at)
            VALUES ($1, $2, $3, $4, $5::bigint, NULL, NULL, $6, $7::timestamptz)
            """,
            [allocationId, branchId, paymentId, invoice.Id, allocatedMinor, recordedBy, now],
            cancellationToken).ConfigureAwait(false);
    }

    public Task SetInvoiceStatusAsync(string invoiceId, string status, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.invoices SET status=$2 WHERE id=$1", [invoiceId, status], cancellationToken);

    public Task FinishWebhookEventAsync(string id, string? invoiceId, string? paymentId, string status, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.payment_webhook_events
            SET invoice_id=coalesce($2, invoice_id), payment_id=$3, reconciliation_status=$4, processed_at=now()
            WHERE id=$1
            """,
            [id, invoiceId, paymentId, status],
            cancellationToken);

    public Task<IReadOnlyList<WebhookItem>> WebhooksAsync(string branchId, NewestFirstCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id, provider, external_event_id, event_type, signature_verified, invoice_id, payment_id,
              amount_minor, currency, reconciliation_status, received_at, processed_at
            FROM forge.payment_webhook_events
            WHERE branch_id=$1
              AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', received_at), id) < ($2::timestamptz, $3::text))
            ORDER BY date_trunc('milliseconds', received_at) DESC, id DESC
            LIMIT $4::int
            """,
            [branchId, after?.At, after?.Id, take],
            row => new WebhookItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetBoolean(4), Text(row, 5), Text(row, 6),
                row.IsDBNull(7) ? null : row.GetInt64(7), Text(row, 8), row.GetString(9),
                Forge.Application.Common.JsTimestamp.Format(row.GetFieldValue<Instant>(10)),
                Forge.Application.Common.JsTimestamp.Format(OptionalInstant(row, 11))),
            cancellationToken);

    private static ProviderRow ReadProvider(DbDataReader row) =>
        new(row.GetString(0), row.GetString(1), Text(row, 2), Text(row, 3), row.GetString(4), row.GetBoolean(5), OptionalInstant(row, 6), Text(row, 7),
            row.GetInt32(8), row.GetFieldValue<Instant>(9), Text(row, 10), Text(row, 11));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? OptionalInstant(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
