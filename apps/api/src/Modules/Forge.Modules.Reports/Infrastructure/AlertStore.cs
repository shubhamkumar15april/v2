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
          WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.due_date<$2::date AND i.total_minor>alloc.net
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
          WHERE branch_id=$1 AND received_at >= now() - make_interval(days => $4)
            AND (event_type ILIKE '%fail%' OR reconciliation_status='unmatched')
            AND NOT EXISTS (SELECT 1 FROM forge.payments p WHERE p.branch_id=$1 AND p.method=e.provider
              AND p.external_reference=e.payload_summary_json->>'externalRef'))
        SELECT (SELECT count(*)::int FROM failed),
          coalesce((SELECT jsonb_agg(f ORDER BY f."receivedAt" DESC,f.id)
            FROM (SELECT * FROM failed ORDER BY "receivedAt" DESC,id LIMIT $3) f),'[]')::text
        """;

    /// <summary><c>jobHealthSql</c> of job-health.ts: one row per branch and daily job.</summary>
    private const string JobHealthSql = """
        SELECT b.id AS branch_id,j.job,c.updated_at AS last_succeeded_at,f.error,
            CASE WHEN coalesce(c.updated_at,b.created_at) < now()-interval '26 hours' THEN 'late'
              WHEN f.error IS NOT NULL THEN 'failing' ELSE 'ok' END AS state
          FROM forge.branches b
          CROSS JOIN (VALUES (1,'membership_lifecycle'),(2,'ledger_reconciliation')) j(place,job)
          LEFT JOIN forge.job_checkpoints c ON c.branch_id=b.id AND c.job_type=j.job
          LEFT JOIN LATERAL (SELECT coalesce(r.safe_error_summary,r.status) AS error FROM forge.job_runs r
            WHERE r.branch_id=b.id AND r.job_type=j.job AND r.status<>'completed'
              AND (c.updated_at IS NULL OR r.started_at>c.updated_at) ORDER BY r.started_at DESC LIMIT 1) f ON true
        """;

    private const string JobsSql = $"""
        SELECT jsonb_agg(jsonb_build_object('job',h.job,'state',h.state,'lastSucceededAt',h.last_succeeded_at,'lastError',h.error) ORDER BY h.job)::text
        FROM ({JobHealthSql} WHERE b.id=$1) h
        """;

    /// <summary>Each part is exactly one row: $1 branch, $2 today, $3 items to list, $4 days of failed payments.</summary>
    private const string AllSql =
        $"SELECT * FROM ({ExpiringSql}) expiring CROSS JOIN ({OverdueSql}) overdue CROSS JOIN ({InactiveSql}) inactive CROSS JOIN ({FailedSql}) failed CROSS JOIN ({JobsSql}) jobs";

    public async Task<AlertGroups> ReadAsync(string branchId, string gymDay, int sample, int days, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            AllSql,
            [branchId, gymDay, sample, days],
            row => new AlertGroups(
                new ExpiringPlansAlert(row.GetInt32(0), row.GetInt32(1), Items<ExpiringPlan>(row.GetString(2))),
                new OverdueDuesAlert(row.GetInt32(3), row.GetInt64(4), Items<OverdueInvoice>(row.GetString(5))),
                new InactiveMembersAlert(row.GetInt32(6) + row.GetInt32(7) + row.GetInt32(8), row.GetInt32(6), row.GetInt32(7), row.GetInt32(8)),
                new FailedPaymentsAlert(row.GetInt32(9), days, Items<FailedPayment>(row.GetString(10))),
                Jobs(row.IsDBNull(11) ? "[]" : row.GetString(11))),
            cancellationToken).ConfigureAwait(false))!;

    public Task<IReadOnlyList<TroubledJob>> TroubledJobsAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT h.branch_id,h.job,h.state,h.error FROM ({JobHealthSql}) h WHERE h.state<>'ok' ORDER BY h.branch_id,h.job",
            [],
            row => new TroubledJob(row.GetString(0), row.GetString(1), row.GetString(2), row.IsDBNull(3) ? null : row.GetString(3)),
            cancellationToken);

    private static BackgroundJobsAlert Jobs(string json)
    {
        var jobs = Items<BackgroundJob>(json);
        return new BackgroundJobsAlert(jobs.Count(job => job.State != "ok"), jobs);
    }

    private static List<T> Items<T>(string json) => JsonSerializer.Deserialize<List<T>>(json, Json)!;
}
