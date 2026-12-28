using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Billing.Application.Ledger;
using NodaTime;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>
/// billing.ts SQL for invoices, payments, allocations and refunds. Plain statements; every parameter is cast where it is
/// used so PostgreSQL never has to infer a type, and dates come back as text exactly as <c>pg</c> returns them.
/// </summary>
internal sealed class LedgerStore(ISqlExecutor sql) : ILedgerStore
{
    private const string InvoiceFields = """
        i.id,i.number,i.member_id,m.member_code,m.first_name||' '||m.last_name,i.issue_date::text,i.due_date::text,
          i.status,i.total_minor,a.net::bigint,CASE WHEN i.status='void' THEN 0 ELSE (i.total_minor-a.net)::bigint END,i.currency,i.version
        """;

    private const string InvoiceTotals =
        "CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE invoice_id=i.id) a";

    private const string PaymentFields = """
        p.id,p.member_id,m.member_code,m.first_name||' '||m.last_name,p.amount_minor,a.net::bigint,r.net::bigint,
          (p.amount_minor-a.net-r.net)::bigint,p.currency,p.method,p.received_at,p.external_reference
        """;

    private const string PaymentTotals = """
        CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE payment_id=p.id) a
          CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.refunds WHERE payment_id=p.id) r
        """;

    private static readonly string InvoicesSql = $"""
        SELECT {InvoiceFields}
        FROM forge.invoices i
        LEFT JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
        {InvoiceTotals}
        WHERE i.branch_id=$1
          AND ($2::text IS NULL OR ($2::text='outstanding' AND i.status<>'void' AND i.total_minor>a.net) OR ($2::text<>'outstanding' AND i.status=$2::text))
          AND ($3::text IS NULL OR i.member_id=$3::text)
          AND ($4::text IS NULL OR i.number ILIKE $4::text OR coalesce(m.search_text,'') ILIKE $4::text)
          AND ($5::date IS NULL OR i.issue_date >= $5::date) AND ($6::date IS NULL OR i.issue_date <= $6::date)
          AND ($7::date IS NULL OR (i.issue_date, i.id) < ($7::date, $8::text))
        ORDER BY i.issue_date DESC,i.id DESC LIMIT $9
        """;

    private static readonly string InvoiceSql = $"""
        SELECT {InvoiceFields},i.void_reason,coalesce(i.billed_to_name,m.first_name||' '||m.last_name),coalesce(i.issued_by_name,b.name),
          CASE WHEN i.issued_by_name IS NULL THEN b.address ELSE i.issued_by_address END
        FROM forge.invoices i JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id {InvoiceTotals}
        WHERE i.branch_id=$1 AND i.id=$2 AND ($3::text IS NULL OR i.member_id=$3::text)
        """;

    private static readonly string PaymentsSql = $"""
        SELECT {PaymentFields}
        FROM forge.payments p
        LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
        {PaymentTotals}
        WHERE p.branch_id=$1 AND ($2::text IS NULL OR p.member_id=$2::text)
          AND ($3::text IS NULL OR p.id ILIKE $3::text OR coalesce(p.external_reference,'') ILIKE $3::text OR coalesce(m.search_text,'') ILIKE $3::text)
          AND ($4::date IS NULL OR (p.received_at AT TIME ZONE $6::text)::date >= $4::date)
          AND ($5::date IS NULL OR (p.received_at AT TIME ZONE $6::text)::date <= $5::date)
          AND ($7::timestamptz IS NULL OR (p.received_at, p.id) < ($7::timestamptz, $8::text))
        ORDER BY p.received_at DESC,p.id DESC LIMIT $9
        """;

    private static readonly string PaymentSql = $"""
        SELECT {PaymentFields} FROM forge.payments p LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
        {PaymentTotals} WHERE p.id=$1 AND p.branch_id=$2
        """;

    public Task<IReadOnlyList<InvoiceListItem>> InvoicesAsync(InvoiceFilter filter, InvoiceCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        return sql.QueryAsync(
            InvoicesSql,
            [filter.BranchId, filter.Status, filter.MemberId, filter.Pattern, filter.From, filter.To, after?.IssueDate, after?.Id, take],
            ReadInvoice,
            cancellationToken);
    }

    public async Task<(InvoiceListItem Invoice, string? VoidReason, InvoiceIssuedAs IssuedAs)?> InvoiceAsync(
        string branchId, string invoiceId, string? onlyMemberId, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
                InvoiceSql,
                [branchId, invoiceId, onlyMemberId],
                row => (ReadInvoice(row), Text(row, 13), new InvoiceIssuedAs(Text(row, 14), row.GetString(15), Text(row, 16))),
                cancellationToken)
            .ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }

    public Task<IReadOnlyList<InvoiceLineItem>> InvoiceLinesAsync(string invoiceId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,invoice_id,description,quantity,unit_price_minor,amount_minor,plan_version_id
            FROM forge.invoice_lines WHERE invoice_id=$1 ORDER BY id
            """,
            [invoiceId],
            row => new InvoiceLineItem(row.GetString(0), row.GetString(1), row.GetString(2), row.GetInt32(3), row.GetInt64(4), row.GetInt64(5), Text(row, 6)),
            cancellationToken);

    public Task<IReadOnlyList<InvoicePaymentItem>> InvoicePaymentsAsync(string branchId, string invoiceId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT p.id,p.received_at,p.method,p.external_reference,sum(pa.amount_minor)::bigint
            FROM forge.payment_allocations pa JOIN forge.payments p ON p.id=pa.payment_id AND p.branch_id=pa.branch_id
            WHERE pa.branch_id=$1 AND pa.invoice_id=$2
            GROUP BY p.id,p.received_at,p.method,p.external_reference
            ORDER BY p.received_at,p.id
            """,
            [branchId, invoiceId],
            row => new InvoicePaymentItem(
                row.GetString(0), JsTimestamp.Format(row.GetFieldValue<Instant>(1)), row.GetString(2), Text(row, 3), row.GetInt64(4)),
            cancellationToken);

    public Task<WaitingOnlinePayment?> WaitingOnlinePaymentAsync(string branchId, string invoiceId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id, amount_minor, expires_at FROM forge.payment_requests WHERE branch_id=$1 AND invoice_id=$2 AND status='open' AND expires_at > now()",
            [branchId, invoiceId],
            row => new WaitingOnlinePayment(row.GetString(0), row.GetInt64(1), JsTimestamp.Format(row.GetFieldValue<Instant>(2))),
            cancellationToken);

    public Task<InvoiceDiscount?> InvoiceDiscountAsync(string branchId, string invoiceId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<InvoiceDiscount>(
            """
            SELECT (e.payload->>'listPriceMinor')::bigint,(e.payload->>'discountMinor')::bigint,e.payload->>'discountReason'
            FROM forge.invoices i
            JOIN forge.memberships s ON s.id=i.membership_id AND s.branch_id=i.branch_id
            JOIN forge.membership_events e
              ON e.event_key IN (s.id||':created:'||s.start_date::text, s.id||':renewed:'||s.start_date::text)
            WHERE i.branch_id=$1 AND i.id=$2 AND coalesce((e.payload->>'discountMinor')::bigint,0) > 0
            ORDER BY e.created_at LIMIT 1
            """,
            [branchId, invoiceId],
            row => new InvoiceDiscount(row.IsDBNull(0) ? 0 : row.GetInt64(0), row.GetInt64(1), Text(row, 2)),
            cancellationToken);

    public async Task<IReadOnlyList<LockedInvoice>> LockInvoicesAsync(string branchId, IReadOnlyList<string> invoiceIds, CancellationToken cancellationToken)
    {
        var ids = invoiceIds.ToArray();
        await sql.ExecuteAsync(
                "SELECT id FROM forge.invoices WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE", [branchId, ids], cancellationToken)
            .ConfigureAwait(false);
        return await ReadLockedAsync(branchId, ids, cancellationToken).ConfigureAwait(false);
    }

    public Task VoidInvoiceAsync(string invoiceId, string reason, string actorUserId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.invoices SET status='void',void_reason=$2,voided_by=$3,voided_at=now(),version=version+1 WHERE id=$1",
            [invoiceId, reason, actorUserId],
            cancellationToken);

    public async Task<IReadOnlyList<LockedInvoice>> LockPayableInvoicesAsync(
        string branchId, string memberId, string currency, CancellationToken cancellationToken)
    {
        var ids = await sql.QueryAsync(
                """
                SELECT id FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND currency=$3 AND status NOT IN ('void','paid')
                ORDER BY id FOR UPDATE
                """,
                [branchId, memberId, currency],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false);
        return ids.Count == 0 ? [] : await ReadLockedAsync(branchId, [.. ids], cancellationToken).ConfigureAwait(false);
    }

    public Task<IReadOnlyList<PaymentListItem>> PaymentsAsync(PaymentFilter filter, PaymentCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        return sql.QueryAsync(
            PaymentsSql,
            [
                filter.BranchId, filter.MemberId, filter.Pattern, filter.From, filter.To, filter.TimeZone,
                after is null ? null : JsTimestamp.Parse(after.ReceivedAt), after?.Id, take,
            ],
            ReadPayment,
            cancellationToken);
    }

    public async Task<PaymentListItem?> PaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(PaymentSql, [paymentId, branchId], ReadPayment, cancellationToken).ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }

    public Task<IReadOnlyList<PaymentAllocationItem>> PaymentAllocationsAsync(string paymentId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id,invoice_id,amount_minor,refund_id,reason FROM forge.payment_allocations WHERE payment_id=$1 ORDER BY created_at,id",
            [paymentId],
            row => new PaymentAllocationItem(row.GetString(0), row.GetString(1), row.GetInt64(2), Text(row, 3), Text(row, 4)),
            cancellationToken);

    public Task<IReadOnlyList<PaymentRefundItem>> PaymentRefundsAsync(string paymentId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id,amount_minor,reason,created_at FROM forge.refunds WHERE payment_id=$1 ORDER BY created_at,id",
            [paymentId],
            row => new PaymentRefundItem(row.GetString(0), row.GetInt64(1), row.GetString(2), JsTimestamp.Format(row.GetFieldValue<Instant>(3))),
            cancellationToken);

    public async Task<LockedPayment?> LockPaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [$"payment:{branchId}:{paymentId}"], cancellationToken)
            .ConfigureAwait(false);
        var rows = await sql.QueryAsync(
                "SELECT id,member_id,amount_minor,currency,method,external_reference FROM forge.payments WHERE id=$1 AND branch_id=$2",
                [paymentId, branchId],
                row => new LockedPayment(row.GetString(0), row.GetString(1), row.GetInt64(2), row.GetString(3), row.GetString(4), Text(row, 5)),
                cancellationToken)
            .ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }

    public async Task<PaymentLedger> LedgerAsync(string paymentId, CancellationToken cancellationToken)
    {
        var amounts = await sql.QueryAsync(
                "SELECT invoice_id,sum(amount_minor)::bigint AS net FROM forge.payment_allocations WHERE payment_id=$1 GROUP BY invoice_id",
                [paymentId],
                row => (InvoiceId: row.GetString(0), Net: row.GetInt64(1)),
                cancellationToken)
            .ConfigureAwait(false);
        var refunded = await sql.QuerySingleAsync(
                "SELECT coalesce(sum(amount_minor),0)::bigint FROM forge.refunds WHERE payment_id=$1", [paymentId], row => row.GetInt64(0), cancellationToken)
            .ConfigureAwait(false);
        return new PaymentLedger(amounts.ToDictionary(a => a.InvoiceId, a => a.Net, StringComparer.Ordinal), amounts.Sum(a => a.Net), refunded);
    }

    public Task JoinCashDeskAsync(string branchId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT id FROM forge.cash_sessions WHERE branch_id=$1 AND status='open' FOR SHARE", [branchId], cancellationToken);

    public Task InsertPaymentAsync(NewPayment payment, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(payment);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text,$9,$10)
            """,
            [
                payment.Id, payment.BranchId, payment.MemberId, payment.AmountMinor, payment.Currency, payment.Method, payment.ReceivedAt,
                payment.ExternalReference, payment.RecordedBy, payment.CreatedAt,
            ],
            cancellationToken);
    }

    public async Task InsertAllocationsAsync(
        string branchId, string paymentId, IReadOnlyList<AllocationRow> allocations, string? refundId, string? reason, string actorUserId,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(allocations);
        if (allocations.Count == 0)
        {
            return;
        }

        // One trip. The sum over the table cannot see the rows this same statement adds, so they are added to it.
        await sql.ExecuteAsync(
                """
                WITH added AS (
                  INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,refund_id,reason,created_by,created_at)
                  SELECT a.id,$1,$2,a.invoice_id,a.amount_minor,$3::text,$4::text,$5,now()
                  FROM unnest($6::text[],$7::text[],$8::bigint[]) a(id,invoice_id,amount_minor)
                  RETURNING invoice_id,amount_minor)
                UPDATE forge.invoices i SET status=CASE WHEN totals.net<=0 THEN 'open'
                  WHEN totals.net>=i.total_minor THEN 'paid' ELSE 'partially_paid' END
                FROM (SELECT a.invoice_id,sum(a.amount_minor)+coalesce((SELECT sum(p.amount_minor)
                    FROM forge.payment_allocations p WHERE p.invoice_id=a.invoice_id),0) AS net
                  FROM added a GROUP BY a.invoice_id) totals
                WHERE i.id=totals.invoice_id AND i.branch_id=$1 AND i.status<>'void'
                """,
                [
                    branchId, paymentId, refundId, reason, actorUserId,
                    allocations.Select(a => a.Id).ToArray(), allocations.Select(a => a.InvoiceId).ToArray(), allocations.Select(a => a.AmountMinor).ToArray(),
                ],
                cancellationToken)
            .ConfigureAwait(false);
    }

    public Task InsertRefundAsync(string branchId, RefundRecord refund, string actorUserId, Instant now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(refund);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$6,$7)
            """,
            [refund.Id, branchId, refund.PaymentId, refund.AmountMinor, refund.Reason, actorUserId, now],
            cancellationToken);
    }

    /// <summary>Read after the lock, in its own statement: one that waited for the lock would still see the old allocations.</summary>
    private Task<IReadOnlyList<LockedInvoice>> ReadLockedAsync(string branchId, string[] ids, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT i.id,i.number,i.member_id,i.currency,i.status,i.version,i.due_date::text,i.total_minor,
              coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0)::bigint
            FROM forge.invoices i WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY i.due_date,i.id
            """,
            [branchId, ids],
            row => new LockedInvoice(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetString(6),
                row.GetInt64(7), row.GetInt64(8)),
            cancellationToken);

    private static InvoiceListItem ReadInvoice(DbDataReader row) =>
        new(
            row.GetString(0), row.GetString(1), row.GetString(2), Text(row, 3), Text(row, 4), row.GetString(5), row.GetString(6), row.GetString(7),
            row.GetInt64(8), row.GetInt64(9), row.GetInt64(10), row.GetString(11), row.GetInt32(12));

    private static PaymentListItem ReadPayment(DbDataReader row) =>
        new(
            row.GetString(0), row.GetString(1), Text(row, 2), Text(row, 3), row.GetInt64(4), row.GetInt64(5), row.GetInt64(6), row.GetInt64(7),
            row.GetString(8), row.GetString(9), JsTimestamp.Format(row.GetFieldValue<Instant>(10)), Text(row, 11), PaymentDisclaimer.For(row.GetString(9)));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
