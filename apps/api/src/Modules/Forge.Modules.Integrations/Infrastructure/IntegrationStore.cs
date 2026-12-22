using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Integrations.Application;
using NodaTime;

namespace Forge.Modules.Integrations.Infrastructure;

/// <summary>SQL from integrations.ts with explicit parameter casts.</summary>
internal sealed class IntegrationStore(ISqlExecutor sql) : IIntegrationStore
{
    private const string ProviderColumns =
        "category, provider, endpoint_url, secret_mask, config_json::text, enabled, last_verified_at, last_error, version, updated_at";

    public Task<IReadOnlyList<ProviderRow>> ProvidersAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {ProviderColumns} FROM forge.provider_connectors WHERE branch_id=$1 ORDER BY category",
            [branchId],
            ReadProvider,
            cancellationToken);

    public Task<ProviderSecretRow?> ProviderAsync(string branchId, string category, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT provider, endpoint_url, secret_ciphertext, secret_mask, enabled, version FROM forge.provider_connectors WHERE branch_id=$1 AND category=$2"
            + (forUpdate ? " FOR UPDATE" : string.Empty),
            [branchId, category],
            row => new ProviderSecretRow(row.GetString(0), Text(row, 1), Text(row, 2), Text(row, 3), row.GetBoolean(4), row.GetInt32(5)),
            cancellationToken);

    public async Task<ProviderRow> UpsertProviderAsync(ProviderWrite write, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            $"""
            INSERT INTO forge.provider_connectors
              (branch_id, category, provider, endpoint_url, secret_ciphertext, secret_mask, config_json,
               enabled, last_error, version, updated_by, updated_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NULL, $9::int, $10, now(), now())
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
            RETURNING {ProviderColumns}
            """,
            [write.BranchId, write.Category, write.Provider, write.EndpointUrl, write.SecretCiphertext, write.SecretMask, write.ConfigJson,
             write.Enabled, write.Version, write.UpdatedBy],
            ReadProvider,
            cancellationToken).ConfigureAwait(false))!;

    public Task TouchProviderAsync(string branchId, string category, bool clearError, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.provider_connectors SET last_verified_at=now()" + (clearError ? ", last_error=NULL" : string.Empty)
            + " WHERE branch_id=$1 AND category=$2",
            [branchId, category],
            cancellationToken);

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

    public Task<IReadOnlyList<ReminderItem>> RemindersAsync(string branchId, string? status, string? channel, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT r.id, r.member_id, m.member_code, trim(m.first_name || ' ' || m.last_name),
              r.channel, r.template_key, r.recipient, r.status, r.attempt_count, r.max_attempts,
              r.next_attempt_at, r.provider_delivery_id, r.last_error, r.created_at, r.sent_at
            FROM forge.reminder_jobs r
            JOIN forge.members m ON m.id = r.member_id
            WHERE r.branch_id = $1
              AND ($2::text IS NULL OR $2::text = 'all' OR r.status = $2::text)
              AND ($3::text IS NULL OR r.channel = $3::text)
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT $4::int
            """,
            [branchId, status, channel, limit],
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

    public Task<IReadOnlyList<DueReminder>> DueRemindersAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id, channel, template_key, recipient, payload_json::text, attempt_count, max_attempts
            FROM forge.reminder_jobs
            WHERE branch_id=$1 AND status IN ('queued','retry_scheduled') AND next_attempt_at <= now()
            ORDER BY next_attempt_at ASC
            LIMIT 25
            """,
            [branchId],
            row => new DueReminder(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetInt32(6)),
            cancellationToken);

    public Task<IReadOnlyList<string>> BranchesWithDueRemindersAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT DISTINCT r.branch_id
            FROM forge.reminder_jobs r
            JOIN forge.provider_connectors p ON p.branch_id = r.branch_id AND p.category = 'messaging' AND p.enabled
            WHERE r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
            ORDER BY r.branch_id
            """,
            [],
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

    public Task<WebhookInvoice?> LockInvoiceAsync(string branchId, string invoiceId, string invoiceNumber, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT i.id, i.member_id, i.total_minor, i.currency, i.status,
              coalesce((SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.invoice_id=i.id), 0)::bigint AS allocated_minor
            FROM forge.invoices i
            WHERE i.branch_id=$1 AND (($2<>'' AND i.id=$2) OR ($2='' AND i.number=$3))
            FOR UPDATE OF i
            """,
            [branchId, invoiceId, invoiceNumber],
            row => new WebhookInvoice(row.GetString(0), row.GetString(1), row.GetInt64(2), row.GetInt64(5), row.GetString(3), row.GetString(4)),
            cancellationToken);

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

    public Task<IReadOnlyList<WebhookItem>> WebhooksAsync(string branchId, string? status, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id, provider, external_event_id, event_type, signature_verified, invoice_id, payment_id,
              amount_minor, currency, reconciliation_status, received_at, processed_at
            FROM forge.payment_webhook_events
            WHERE branch_id=$1 AND ($2::text IS NULL OR $2::text='all' OR reconciliation_status=$2::text)
            ORDER BY received_at DESC, id DESC
            LIMIT $3::int
            """,
            [branchId, status, limit],
            row => new WebhookItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetBoolean(4), Text(row, 5), Text(row, 6),
                row.IsDBNull(7) ? null : row.GetInt64(7), Text(row, 8), row.GetString(9),
                Forge.Application.Common.JsTimestamp.Format(row.GetFieldValue<Instant>(10)),
                Forge.Application.Common.JsTimestamp.Format(OptionalInstant(row, 11))),
            cancellationToken);

    public Task<IReadOnlyList<JournalEntry>> JournalAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT to_char(p.received_at AT TIME ZONE $4::text, 'YYYY-MM-DD') AS entry_date,
              'RECEIPT' AS entry_type,
              coalesce(p.external_reference, p.id) AS reference,
              coalesce(m.member_code, p.member_id) AS party,
              p.amount_minor::text AS amount_minor,
              p.currency,
              p.method AS method_or_category
            FROM forge.payments p
            LEFT JOIN forge.members m ON m.id = p.member_id
            WHERE p.branch_id=$1
              AND (p.received_at AT TIME ZONE $4::text)::date BETWEEN $2::date AND $3::date
            UNION ALL
            SELECT e.expense_date::text,
              'EXPENSE',
              coalesce(e.reference, e.id),
              e.supplier,
              e.amount_minor::text,
              e.currency,
              e.category
            FROM forge.expenses e
            WHERE e.branch_id=$1 AND e.expense_date BETWEEN $2::date AND $3::date
            ORDER BY 1 ASC, 2 ASC
            """,
            [branchId, fromDay, toDay, timeZone],
            row => new JournalEntry(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetString(5), row.GetString(6)),
            cancellationToken);

    private static ProviderRow ReadProvider(DbDataReader row) =>
        new(row.GetString(0), row.GetString(1), Text(row, 2), Text(row, 3), row.GetString(4), row.GetBoolean(5), OptionalInstant(row, 6), Text(row, 7),
            row.GetInt32(8), row.GetFieldValue<Instant>(9));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? OptionalInstant(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
