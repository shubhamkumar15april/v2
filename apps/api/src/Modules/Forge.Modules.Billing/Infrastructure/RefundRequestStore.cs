using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Billing.Application.Ledger;
using NodaTime;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>refunds.ts SQL with explicit parameter casts.</summary>
internal sealed class RefundRequestStore(ISqlExecutor sql) : IRefundRequestStore
{
    private const string Provider = "razorpay";

    private const string Item = """
        r.id, r.amount_minor, r.reason, r.status, r.last_error, r.refund_id, r.created_at,
          (SELECT u.display_name FROM forge.users u WHERE u.id=r.created_by),
          (SELECT u.display_name FROM forge.users u WHERE u.id=to_jsonb(r)->>'decided_by')
        """;

    /// <summary>Every run for the first hour, then once an hour: Razorpay may take days to finish a refund.</summary>
    private const string CheckDue = """
        (r.last_checked_at IS NULL OR r.last_checked_at <= now() -
          CASE WHEN r.created_at > now() - interval '1 hour' THEN interval '4 minutes' ELSE interval '1 hour' END)
        """;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public Task<string?> OpenStatusAsync(string paymentId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT status FROM forge.payment_refund_requests WHERE payment_id=$1 AND status IN ('pending','awaiting_approval')",
            [paymentId],
            row => row.GetString(0),
            cancellationToken);

    public Task<(string Status, bool ThroughProvider)?> LockAsync(string branchId, string requestId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<(string, bool)?>(
            "SELECT status,through_provider FROM forge.payment_refund_requests WHERE branch_id=$1 AND id=$2 FOR UPDATE",
            [branchId, requestId],
            row => (row.GetString(0), row.GetBoolean(1)),
            cancellationToken);

    public Task DecideAsync(string branchId, string requestId, string status, string? refundId, string decidedBy, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.payment_refund_requests SET status=$3,refund_id=$4::text,decided_by=$5,decided_at=now(),updated_at=now()
            WHERE branch_id=$1 AND id=$2
            """,
            [branchId, requestId, status, refundId, decidedBy],
            cancellationToken);

    public Task InsertAsync(NewRefundRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        // through_provider is true by default: right for the ones sent at once, also in a database without the column yet.
        var waits = request.Status != "pending";
        return sql.ExecuteAsync(
            $"""
            INSERT INTO forge.payment_refund_requests
              (id, branch_id, payment_id, provider, amount_minor, currency, reason, deallocations, status, last_checked_at,
               created_by, created_at, updated_at{(waits ? ", through_provider" : string.Empty)})
            VALUES ($1, $2, $3, $4::text, $5::bigint, $6, $7, $8::jsonb, $10::text, CASE WHEN $10::text='pending' THEN now() END, $9, now(), now(){(waits ? $", $4::text='{Provider}'" : string.Empty)})
            """,
            [
                request.Id, request.BranchId, request.PaymentId, request.Provider, request.AmountMinor, request.Currency, request.Reason,
                JsonSerializer.Serialize(request.Deallocations, Json), request.CreatedBy, request.Status,
            ],
            cancellationToken);
    }

    public Task<RefundRequestRow?> FindAsync(string branchId, string requestId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT r.id, r.payment_id, p.external_reference, r.amount_minor, r.currency, r.reason,
              r.deallocations::text, r.status, r.provider_refund_id, r.created_by,
              to_jsonb(r)->>'decided_by'
            FROM forge.payment_refund_requests r JOIN forge.payments p ON p.id=r.payment_id
            WHERE r.branch_id=$1 AND r.id=$2
            """,
            [branchId, requestId],
            row => new RefundRequestRow(
                row.GetString(0), row.GetString(1), Text(row, 2), row.GetInt64(3), row.GetString(4), row.GetString(5),
                JsonSerializer.Deserialize<List<AllocationRequest>>(row.GetString(6), Json) ?? [], row.GetString(7), Text(row, 8), row.GetString(9), Text(row, 10)),
            cancellationToken);

    public Task<PaymentRefundRequestItem?> ItemAsync(string branchId, string requestId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {Item} FROM forge.payment_refund_requests r WHERE r.branch_id=$1 AND r.id=$2", [branchId, requestId], ReadItem, cancellationToken);

    public Task<IReadOnlyList<PaymentRefundRequestItem>> ListAsync(string paymentId, string readerId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {Item}, r.created_by=$2 FROM forge.payment_refund_requests r WHERE r.payment_id=$1 ORDER BY r.created_at,r.id",
            [paymentId, readerId],
            row => ReadItem(row) with { RequestedByMe = row.GetBoolean(9) },
            cancellationToken);

    public Task UpdateAsync(string branchId, string requestId, RefundRequestOutcome outcome, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(outcome);
        return sql.ExecuteAsync(
            """
            UPDATE forge.payment_refund_requests
            SET status=$3, provider_refund_id=$4, refund_id=$5::text, last_error=$6::text, last_checked_at=now(), updated_at=now()
            WHERE branch_id=$1 AND id=$2
            """,
            [branchId, requestId, outcome.Status, outcome.ProviderRefundId, outcome.RefundId, outcome.Error],
            cancellationToken);
    }

    public async Task<bool> FailAsync(string branchId, string requestId, string reason, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            UPDATE forge.payment_refund_requests SET status='failed', last_error=$3, last_checked_at=now(), updated_at=now()
            WHERE branch_id=$1 AND id=$2 AND status='pending' RETURNING id
            """,
            [branchId, requestId, reason],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;

    public Task InsertAlertAsync(RefundAlert alert, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(alert);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.payment_webhook_events
              (id, branch_id, provider, external_event_id, event_type, signature_verified,
               payment_id, amount_minor, currency, reconciliation_status, payload_summary_json, received_at, processed_at)
            VALUES ($1, $2, $3, $4, $5, false, $6, $7::bigint, $8, $9, $10::jsonb, now(), now())
            ON CONFLICT (branch_id, provider, external_event_id) DO NOTHING
            """,
            [
                alert.Id, alert.BranchId, Provider, $"{alert.EventType}:{alert.ProviderRefundId}", alert.EventType, alert.PaymentId, alert.AmountMinor,
                alert.Currency, alert.ReconciliationStatus,
                JsonSerializer.Serialize(new { eventType = alert.EventType, externalRef = alert.ProviderRefundId }, Json),
            ],
            cancellationToken);
    }

    public Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT b.id FROM forge.branches b
            WHERE EXISTS (SELECT 1 FROM forge.payment_refund_requests r
              JOIN forge.provider_connectors c ON c.branch_id=r.branch_id AND c.category='payment' AND c.enabled
                AND c.api_key_ciphertext IS NOT NULL
              WHERE r.branch_id=b.id AND r.status='pending' AND {CheckDue})
            ORDER BY random()
            """,
            [],
            row => row.GetString(0),
            cancellationToken);

    public Task<IReadOnlyList<string>> ClaimDueAsync(string branchId, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            UPDATE forge.payment_refund_requests SET last_checked_at=now()
            WHERE id IN (SELECT r.id FROM forge.payment_refund_requests r
              WHERE r.branch_id=$1 AND r.status='pending' AND {CheckDue}
              ORDER BY r.last_checked_at NULLS FIRST LIMIT $2 FOR UPDATE SKIP LOCKED)
            RETURNING id
            """,
            [branchId, take],
            row => row.GetString(0),
            cancellationToken);

    private static PaymentRefundRequestItem ReadItem(DbDataReader row) =>
        new(row.GetString(0), row.GetInt64(1), row.GetString(2), row.GetString(3), Text(row, 4), Text(row, 5),
            JsTimestamp.Format(row.GetFieldValue<Instant>(6)), Text(row, 7), Text(row, 8));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
