using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modules.Reports.Application.Alerts;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>
/// SQL from alerts.ts. The lists are aggregated to JSON in the same statement as their count, so both come from one
/// snapshot. <c>member_access_status()</c> is written out as a grouped query (ADR 0004: no database functions).
/// </summary>
internal sealed class AlertStore(ISqlExecutor sql) : IAlertStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private const string RenewalWindow =
        "coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)";

    private const string ExpiringSql = $"""
        WITH due AS (
          SELECT s.id AS "membershipId",s.member_id AS "memberId",m.member_code AS "memberCode",
            trim(m.first_name||' '||m.last_name) AS "memberName",p.name AS "planName",s.end_date::text AS "endDate"
          FROM forge.memberships s
          JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
          JOIN forge.plan_versions v ON v.id=s.plan_version_id
          JOIN forge.plans p ON p.id=v.plan_id
          WHERE s.branch_id=$1 AND s.status='active' AND s.cancel_effective_date IS NULL AND m.status<>'anonymized'
            AND s.end_date BETWEEN $2::date AND $2::date + {RenewalWindow}
            AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id))
        SELECT (SELECT count(*)::int FROM due),{RenewalWindow},
          coalesce((SELECT jsonb_agg(d ORDER BY d."endDate",d."membershipId")
            FROM (SELECT * FROM due ORDER BY "endDate","membershipId" LIMIT $3) d),'[]')::text
        """;

    private const string OverdueSql = """
        WITH overdue AS (
          SELECT i.id AS "invoiceId",i.number AS "invoiceNumber",i.member_id AS "memberId",m.member_code AS "memberCode",
            trim(m.first_name||' '||m.last_name) AS "memberName",i.due_date::text AS "dueDate",
            (i.total_minor-alloc.net)::bigint AS "outstandingMinor",i.currency
          FROM forge.invoices i
          JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
          CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations
            WHERE invoice_id=i.id) alloc
          WHERE i.branch_id=$1 AND i.status<>'void' AND i.due_date<$2::date AND i.total_minor>alloc.net
            AND m.status<>'anonymized')
        SELECT (SELECT count(*)::int FROM overdue),(SELECT coalesce(sum("outstandingMinor"),0)::bigint FROM overdue),
          coalesce((SELECT jsonb_agg(o ORDER BY o."dueDate",o."invoiceId")
            FROM (SELECT * FROM overdue ORDER BY "dueDate","invoiceId" LIMIT $3) o),'[]')::text
        """;

    private const string InactiveSql = """
        SELECT count(*) FILTER (WHERE a.status='expired')::int,count(*) FILTER (WHERE a.status='frozen')::int,
          count(*) FILTER (WHERE a.status='none')::int
        FROM (
          SELECT CASE
            WHEN bool_or(s.status='active' AND s.start_date<=$2::date AND s.end_date+grace.days>=$2::date) THEN 'active'
            WHEN bool_or(s.status='frozen') THEN 'frozen'
            WHEN bool_or(s.status='scheduled' AND s.start_date>$2::date) THEN 'scheduled'
            WHEN count(s.id)>0 THEN 'expired'
            ELSE 'none' END AS status
          FROM forge.members m
          CROSS JOIN (SELECT greatest(coalesce((SELECT (value->>'graceDays')::int FROM forge.settings
            WHERE branch_id=$1 AND key='policies'),0),0) AS days) grace
          LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
          WHERE m.branch_id=$1 AND m.status NOT IN ('anonymized','inactive') GROUP BY m.id) a
        """;

    private const string FailedSql = """
        WITH failed AS (
          SELECT id,event_type AS "eventType",reconciliation_status AS "reconciliationStatus",
            amount_minor AS "amountMinor",currency,received_at AS "receivedAt"
          FROM forge.payment_webhook_events e
          WHERE branch_id=$1 AND received_at >= now() - make_interval(days => $2)
            AND (event_type ILIKE '%fail%' OR reconciliation_status='unmatched')
            AND NOT EXISTS (SELECT 1 FROM forge.payments p WHERE p.branch_id=$1 AND p.method=e.provider
              AND p.external_reference=e.payload_summary_json->>'externalRef'))
        SELECT (SELECT count(*)::int FROM failed),
          coalesce((SELECT jsonb_agg(f ORDER BY f."receivedAt" DESC,f.id)
            FROM (SELECT * FROM failed ORDER BY "receivedAt" DESC,id LIMIT $3) f),'[]')::text
        """;

    public async Task<ExpiringPlansAlert> ExpiringPlansAsync(string branchId, string gymDay, int sample, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            ExpiringSql,
            [branchId, gymDay, sample],
            row => new ExpiringPlansAlert(row.GetInt32(0), row.GetInt32(1), Items<ExpiringPlan>(row.GetString(2))),
            cancellationToken).ConfigureAwait(false))!;

    public async Task<OverdueDuesAlert> OverdueDuesAsync(string branchId, string gymDay, int sample, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            OverdueSql,
            [branchId, gymDay, sample],
            row => new OverdueDuesAlert(row.GetInt32(0), row.GetInt64(1), Items<OverdueInvoice>(row.GetString(2))),
            cancellationToken).ConfigureAwait(false))!;

    public async Task<InactiveMembersAlert> InactiveMembersAsync(string branchId, string gymDay, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            InactiveSql,
            [branchId, gymDay],
            row => new InactiveMembersAlert(row.GetInt32(0) + row.GetInt32(1) + row.GetInt32(2), row.GetInt32(0), row.GetInt32(1), row.GetInt32(2)),
            cancellationToken).ConfigureAwait(false))!;

    public async Task<FailedPaymentsAlert> FailedPaymentsAsync(string branchId, int days, int sample, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            FailedSql,
            [branchId, days, sample],
            row => new FailedPaymentsAlert(row.GetInt32(0), days, Items<FailedPayment>(row.GetString(1))),
            cancellationToken).ConfigureAwait(false))!;

    private static List<T> Items<T>(string json) => JsonSerializer.Deserialize<List<T>>(json, Json)!;
}
