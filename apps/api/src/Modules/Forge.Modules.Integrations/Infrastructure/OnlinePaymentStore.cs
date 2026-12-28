using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Integrations.Application;
using NodaTime;

namespace Forge.Modules.Integrations.Infrastructure;

/// <summary>SQL from online-payments.ts with explicit parameter casts.</summary>
internal sealed class OnlinePaymentStore(ISqlExecutor sql) : IOnlinePaymentStore
{
    private const string Columns =
        "r.id, r.invoice_id, r.amount_minor, r.currency, r.status, r.provider_link_id, r.pay_url, r.payment_id, r.expires_at";

    /// <summary>
    /// Which open requests the job asks about: every run for the first hour, when people pay, then once an hour. A link
    /// lives for a day; one Razorpay still cannot tell about three days after its end is left alone.
    /// </summary>
    private const string CheckDue = """
        (r.last_checked_at IS NULL OR r.last_checked_at <= now() -
          CASE WHEN r.created_at > now() - interval '1 hour' THEN interval '4 minutes' ELSE interval '1 hour' END)
          AND r.created_at <= now() - interval '1 minute' AND r.expires_at > now() - interval '3 days'
        """;

    public async Task<(string KeyId, string Ciphertext)?> KeysAsync(string branchId, CancellationToken cancellationToken)
    {
        var row = await sql.QuerySingleAsync(
            """
            SELECT api_key_id, api_key_ciphertext FROM forge.provider_connectors
            WHERE branch_id=$1 AND category='payment' AND enabled AND api_key_id IS NOT NULL AND api_key_ciphertext IS NOT NULL
            """,
            [branchId],
            r => new[] { r.GetString(0), r.GetString(1) },
            cancellationToken).ConfigureAwait(false);
        return row is null ? null : (row[0], row[1]);
    }

    public Task<string?> InvoiceNumberAsync(
        string branchId, string invoiceId, bool ownOnly, string? memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT number FROM forge.invoices WHERE branch_id=$1 AND id=$2 AND (NOT $3::bool OR member_id=$4::text)",
            [branchId, invoiceId, ownOnly, memberId],
            row => row.GetString(0),
            cancellationToken);

    public async Task<PayableInvoice?> LockPayableAsync(string branchId, string invoiceId, CancellationToken cancellationToken)
    {
        await sql.QuerySingleAsync(
            "SELECT id FROM forge.invoices WHERE branch_id=$1 AND id=$2 FOR UPDATE", [branchId, invoiceId], row => row.GetString(0), cancellationToken)
            .ConfigureAwait(false);
        return await sql.QuerySingleAsync(
            """
            SELECT i.currency, i.status,
              (i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))::bigint, m.status
            FROM forge.invoices i JOIN forge.members m ON m.id=i.member_id WHERE i.branch_id=$1 AND i.id=$2
            """,
            [branchId, invoiceId],
            row => new PayableInvoice(row.GetString(0), row.GetString(1), row.GetInt64(2), row.GetString(3)),
            cancellationToken).ConfigureAwait(false);
    }

    public Task<PaymentRequestRow?> RequestAsync(string branchId, string invoiceId, string requestId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {Columns} FROM forge.payment_requests r WHERE r.branch_id=$1 AND r.invoice_id=$2 AND r.id=$3",
            [branchId, invoiceId, requestId],
            Read,
            cancellationToken);

    public Task<PaymentRequestRow?> WaitingAsync(string branchId, string invoiceId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {Columns} FROM forge.payment_requests r WHERE r.branch_id=$1 AND r.invoice_id=$2 AND r.status='open'",
            [branchId, invoiceId],
            Read,
            cancellationToken);

    public Task<string?> RequestInvoiceAsync(string branchId, string requestId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT invoice_id FROM forge.payment_requests WHERE branch_id=$1 AND id=$2", [branchId, requestId], row => row.GetString(0), cancellationToken);

    public Task<IReadOnlyList<PaymentRequestRow>> SettledElsewhereAsync(
        string branchId, IReadOnlyCollection<string> invoiceIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT {Columns}
            FROM forge.payment_requests r JOIN forge.invoices i ON i.id=r.invoice_id
            WHERE r.branch_id=$1 AND r.invoice_id=ANY($2::text[]) AND r.status='open'
              AND (i.status='void' OR r.amount_minor > i.total_minor
                - coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))
            """,
            [branchId, invoiceIds.ToArray()],
            Read,
            cancellationToken);

    public async Task<PaymentRequestRow> InsertRequestAsync(NewPaymentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.payment_requests
              (id, branch_id, invoice_id, provider, amount_minor, currency, status, expires_at, created_by, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5::bigint, $6, 'open', $7::timestamptz, $8, now(), now())
            """,
            [request.Id, request.BranchId, request.InvoiceId, RazorpayWebhook.Provider, request.AmountMinor, request.Currency, request.ExpiresAt, request.CreatedBy],
            cancellationToken).ConfigureAwait(false);
        return new PaymentRequestRow(request.Id, request.InvoiceId, request.AmountMinor, request.Currency, "open", null, null, null, request.ExpiresAt);
    }

    public Task SaveLinkAsync(string requestId, PaymentLink link, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(link);
        return sql.ExecuteAsync(
            "UPDATE forge.payment_requests SET provider_link_id=$2, pay_url=$3, last_checked_at=now(), updated_at=now() WHERE id=$1",
            [requestId, link.Id, link.Url],
            cancellationToken);
    }

    public async Task<bool> ClaimCheckAsync(string requestId, int intervalSeconds, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            UPDATE forge.payment_requests SET last_checked_at=now()
            WHERE id=$1 AND status='open'
              AND (last_checked_at IS NULL OR last_checked_at <= now() - make_interval(secs => $2::int)) RETURNING id
            """,
            [requestId, intervalSeconds],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;

    public Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT b.id FROM forge.branches b
            WHERE EXISTS (SELECT 1 FROM forge.payment_requests r
              JOIN forge.provider_connectors c ON c.branch_id=r.branch_id AND c.category='payment' AND c.enabled
                AND c.api_key_ciphertext IS NOT NULL
              WHERE r.branch_id=b.id AND r.status='open' AND {CheckDue})
            ORDER BY random()
            """,
            [],
            row => row.GetString(0),
            cancellationToken);

    public Task<IReadOnlyList<PaymentRequestRow>> ClaimDueAsync(string branchId, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            WITH due AS (
              SELECT r.id FROM forge.payment_requests r
              WHERE r.branch_id=$1 AND r.status='open' AND {CheckDue}
              ORDER BY r.last_checked_at NULLS FIRST LIMIT $2 FOR UPDATE SKIP LOCKED
            )
            UPDATE forge.payment_requests r SET last_checked_at=now() FROM due WHERE r.id=due.id
            RETURNING {Columns}
            """,
            [branchId, take],
            Read,
            cancellationToken);

    public Task CloseRequestAsync(string requestId, string status, string? reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.payment_requests SET status=$2, last_error=$3, updated_at=now() WHERE id=$1 AND status='open'",
            [requestId, status, reason],
            cancellationToken);

    public Task FinishRequestAsync(
        string branchId, string requestId, string status, string providerPaymentId, string? paymentId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.payment_requests
            SET status=$3, provider_payment_id=$4, payment_id=$5, last_error=NULL, updated_at=now()
            WHERE branch_id=$1 AND id=$2 AND status<>'paid'
            """,
            [branchId, requestId, status, providerPaymentId, paymentId],
            cancellationToken);

    public Task LockCaptureAsync(string branchId, string providerPaymentId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [$"gateway-payment:{branchId}:{providerPaymentId}"], cancellationToken);

    public Task HealEventsAsync(
        string branchId, string paymentId, string invoiceId, IReadOnlyCollection<string> eventIds, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.payment_webhook_events
            SET reconciliation_status='duplicate', payment_id=$3, invoice_id=coalesce(invoice_id,$4)
            WHERE branch_id=$1 AND provider=$2 AND external_event_id=ANY($5::text[]) AND reconciliation_status='unmatched'
            """,
            [branchId, RazorpayWebhook.Provider, paymentId, invoiceId, eventIds.ToArray()],
            cancellationToken);

    public Task InsertUnmatchedCheckAsync(
        string id, string branchId, string invoiceId, string providerPaymentId, long amountMinor, string currency, string summaryJson,
        CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.payment_webhook_events
              (id, branch_id, provider, external_event_id, event_type, signature_verified,
               invoice_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at, processed_at)
            VALUES ($1, $2, $3, $4, 'payment_link.checked', false, $5, $6::bigint, $7, 'unmatched', $8::jsonb, now(), now())
            ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING
            """,
            [id, branchId, RazorpayWebhook.Provider, $"payment_link.checked:{providerPaymentId}", invoiceId, amountMinor, currency, summaryJson],
            cancellationToken);

    private static PaymentRequestRow Read(DbDataReader row) =>
        new(row.GetString(0), row.GetString(1), row.GetInt64(2), row.GetString(3), row.GetString(4), Text(row, 5), Text(row, 6), Text(row, 7),
            row.GetFieldValue<Instant>(8));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
