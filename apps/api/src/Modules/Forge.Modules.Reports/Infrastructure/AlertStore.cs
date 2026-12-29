using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Rules;
using Forge.Modules.Reports.Application.Alerts;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>
/// SQL from alerts.ts. The lists are aggregated to JSON in the same statement as their count, so both come from one
/// snapshot. Who is due, overdue or without a plan comes from the shared rules (ADR 0004: no database functions).
/// </summary>
internal sealed class AlertStore(ISqlExecutor sql) : IAlertStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static readonly string ExpiringSql = $"""
        WITH due AS (
          SELECT s.id AS "membershipId",s.member_id AS "memberId",m.member_code AS "memberCode",
            trim(m.first_name||' '||m.last_name) AS "memberName",p.name AS "planName",s.end_date::text AS "endDate"
          FROM forge.memberships s
          JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
          JOIN forge.plan_versions v ON v.id=s.plan_version_id
          JOIN forge.plans p ON p.id=v.plan_id
          WHERE s.branch_id=$1 AND {RenewalRules.EndingSoonSql("s", "$2::date")})
        SELECT (SELECT count(*)::int FROM due),{RenewalRules.WindowSql()},
          coalesce((SELECT jsonb_agg(d ORDER BY d."endDate",d."membershipId")
            FROM (SELECT * FROM due ORDER BY "endDate","membershipId" LIMIT $3) d),'[]')::text
        """;

    private static readonly string OverdueSql = $"""
        WITH overdue AS (
          SELECT i.id AS "invoiceId",i.number AS "invoiceNumber",i.member_id AS "memberId",m.member_code AS "memberCode",
            trim(m.first_name||' '||m.last_name) AS "memberName",i.due_date::text AS "dueDate",
            (i.total_minor-alloc.net)::bigint AS "outstandingMinor",i.currency
          FROM forge.invoices i
          JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
          CROSS JOIN LATERAL (SELECT {BalanceRules.AllocatedSql()} AS net) alloc
          WHERE i.branch_id=$1 AND {BalanceRules.OverdueSql("$2::date", "alloc.net")}
            AND m.status<>'anonymized')
        SELECT (SELECT count(*)::int FROM overdue),(SELECT coalesce(sum("outstandingMinor"),0)::bigint FROM overdue),
          coalesce((SELECT jsonb_agg(o ORDER BY o."dueDate",o."invoiceId")
            FROM (SELECT * FROM overdue ORDER BY "dueDate","invoiceId" LIMIT $3) o),'[]')::text
        """;

    private const string InactiveSql = $"""
        SELECT count(*) FILTER (WHERE a.status='expired')::int,count(*) FILTER (WHERE a.status='frozen')::int,
          count(*) FILTER (WHERE a.status='none')::int
        FROM ({MemberRules.BranchStatusSql}) a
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

    /// <summary>What waits for the reader's approval.</summary>
    private static readonly string ApprovalsSql = $"""
        WITH waiting AS (
          SELECT a.id,a.kind,a."amountMinor",a.currency,a."createdAt",a."requestedByName"
          FROM ({ApprovalRules.ListSql("$7", "$1", "$5", "$8")}) a WHERE a."canApprove")
        SELECT (SELECT count(*)::int FROM waiting) AS count,
          coalesce((SELECT jsonb_agg(w ORDER BY w."createdAt",w.id)
            FROM (SELECT * FROM waiting ORDER BY "createdAt",id LIMIT $3) w),'[]')::text AS items
        """;

    /// <summary>A desk that closed short of cash is news for this long.</summary>
    private const int CashDays = 7;

    private const string ShortagesSql = """
        WITH short AS (
          SELECT c.id,c.closed_at AS "closedAt",-c.variance_minor AS "shortMinor",u.display_name AS "closedByName"
          FROM forge.cash_sessions c LEFT JOIN forge.users u ON u.id=c.closed_by
          WHERE c.branch_id=$1 AND c.status='closed' AND c.variance_minor<0 AND c.closed_at>=now()-make_interval(days=>$10::int))
        SELECT (SELECT count(*)::int FROM short) AS count,
          coalesce((SELECT jsonb_agg(s ORDER BY s."closedAt" DESC,s.id)
            FROM (SELECT * FROM short ORDER BY "closedAt" DESC,id LIMIT $3) s),'[]')::text AS items
        """;

    /// <summary>Locked accounts and new Owners are news for this long; the audit log keeps them.</summary>
    private const int AccountDays = 2;

    // A change is kept in the log of the branch its author was working in, so whoever may read every log ($9) hears of it in any branch.
    // Only then is the branch's organization read: a database without the newest updates has none.
    private static string AccountsSql(bool everyLog) => $"""
        WITH seen AS (
          SELECT e.id,CASE e.action WHEN 'invitation.accepted' THEN 'role.assigned' ELSE e.action END AS action,
            e.occurred_at AS "occurredAt",u.display_name AS "personName",e.ip_address AS "ipAddress",
            e.metadata->>'role' AS role
          FROM forge.audit_events e LEFT JOIN forge.users u
            ON u.id=CASE WHEN e.action IN ('invitation.accepted','organization.rule_changed') THEN e.actor_user_id ELSE e.entity_id END
          WHERE e.branch_id={(everyLog ? "ANY(ARRAY(SELECT b.id FROM forge.branches b WHERE b.organization_id=$7::text))" : "$1")}
            AND e.occurred_at>=now()-make_interval(days=>$6::int)
            AND ((e.action IN ('auth.sign_in_failed','auth.step_up_failed') AND e.metadata->>'locked'='true')
              OR (e.action IN ('role.assigned','invitation.accepted') AND e.metadata->>'role' IN ('org_head','owner'))
              OR e.action='organization.rule_changed'))
        SELECT (SELECT count(*)::int FROM seen) AS count,
          coalesce((SELECT jsonb_agg(s ORDER BY s."occurredAt" DESC,s.id)
            FROM (SELECT * FROM seen ORDER BY "occurredAt" DESC,id LIMIT $3) s),'[]')::text AS items
        """;

    private const string Nothing = "SELECT 0 AS count,'[]'::text AS items";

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

    /// <summary>Each part is exactly one row: $1 branch, $2 today, $3 items to list, $4 days of failed payments, $5 the reader, $6 days of account events, $7 the organization, $8 what the reader may approve, $9 whether they read every log, $10 days of cash shortages.</summary>
    private static string AllSql(AlertReader reader) =>
        $"SELECT expiring.*,overdue.*,inactive.*,failed.*,jobs.*,approvals.*,accounts.*,shortages.*,$5::text,$6::int,$7::text,$8::text[],$9::bool,$10::int FROM ({ExpiringSql}) expiring CROSS JOIN ({OverdueSql}) overdue CROSS JOIN ({InactiveSql}) inactive CROSS JOIN ({FailedSql}) failed CROSS JOIN ({JobsSql}) jobs"
        + $" CROSS JOIN ({(reader.Approvals ? ApprovalsSql : Nothing)}) approvals CROSS JOIN ({(reader.AccountSecurity ? AccountsSql(reader.EveryLog) : Nothing)}) accounts"
        + $" CROSS JOIN ({(reader.CashDesk ? ShortagesSql : Nothing)}) shortages";

    public async Task<AlertGroups> ReadAsync(string branchId, string gymDay, int sample, int days, AlertReader reader, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            AllSql(reader),
            [branchId, gymDay, sample, days, reader.UserId, AccountDays, reader.OrganizationId, reader.Kinds.ToArray(), reader.EveryLog, CashDays],
            row => new AlertGroups(
                new ExpiringPlansAlert(row.GetInt32(0), row.GetInt32(1), Items<ExpiringPlan>(row.GetString(2))),
                new OverdueDuesAlert(row.GetInt32(3), row.GetInt64(4), Items<OverdueInvoice>(row.GetString(5))),
                new InactiveMembersAlert(row.GetInt32(6) + row.GetInt32(7) + row.GetInt32(8), row.GetInt32(6), row.GetInt32(7), row.GetInt32(8)),
                new FailedPaymentsAlert(row.GetInt32(9), days, Items<FailedPayment>(row.GetString(10))),
                new ApprovalsAlert(row.GetInt32(12), Items<WaitingApproval>(row.GetString(13))),
                new CashShortagesAlert(row.GetInt32(16), CashDays, Items<CashShortage>(row.GetString(17))),
                new AccountSecurityAlert(row.GetInt32(14), AccountDays, Items<AccountSecurityEvent>(row.GetString(15))),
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
