using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Application;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using NodaTime;

namespace Forge.Modules.Organization.Infrastructure;

/// <summary>SQL from admin.ts and features/branches.ts.</summary>
internal sealed class OrganizationStore(ISqlExecutor sql) : IOrganizationStore
{
    private const string BranchColumns = "b.id,b.name,b.time_zone,b.currency,b.default_country_code,b.financial_year_start_month,b.is_default,b.version";

    /// <summary>When the branch was closed: the <c>closure</c> settings row exists only while it is closed.</summary>
    private const string ClosedAtColumn = "(SELECT c.value->>'closedAt' FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')";

    /// <summary>Whether Pay now works at the branch: Razorpay is on and its API keys are saved.</summary>
    private const string OnlinePaymentsColumn =
        "EXISTS (SELECT 1 FROM forge.provider_connectors pc WHERE pc.branch_id=b.id AND pc.category='payment' AND pc.enabled AND pc.api_key_ciphertext IS NOT NULL)";

    private const string BranchSummarySql = $"""
        SELECT {BranchColumns}, (b.id=$2),NULL::int,NULL::int,b.address,b.upi_vpa,b.upi_payee_name,{ClosedAtColumn},{OnlinePaymentsColumn}
        FROM forge.branches b WHERE b.id=$1
        """;

    private const string BranchHistorySql = """
        SELECT e.id,e.occurred_at,e.action,u.display_name,e.actor_role,e.metadata::text
        FROM forge.audit_events e LEFT JOIN forge.users u ON u.id=e.actor_user_id
        WHERE e.entity_type='branch' AND e.entity_id=$1 AND e.action=ANY($2::text[])
          AND ($3::timestamptz IS NULL OR (e.occurred_at,e.id) < ($3::timestamptz,$4::text))
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT $5
        """;

    /// <summary>What happened in the period, from the records themselves (branch-admin.ts <c>liveFigures</c>).</summary>
    private const string LiveFiguresSql = """
        SELECT (SELECT count(*)::int FROM forge.attendance a WHERE a.branch_id=r.id
            AND a.gym_day BETWEEN r.from_day AND r.to_day) AS check_ins,
          coalesce((SELECT sum(y.amount_minor) FROM forge.payments y WHERE y.branch_id=r.id
            AND y.received_at>=r.lo AND y.received_at<r.hi),0)::float8 AS payments,
          coalesce((SELECT sum(f.amount_minor) FROM forge.refunds f WHERE f.branch_id=r.id
            AND f.created_at>=r.lo AND f.created_at<r.hi),0)::float8 AS refunds,
          coalesce((SELECT sum(e.amount_minor) FROM forge.expenses e WHERE e.branch_id=r.id
            AND e.expense_date BETWEEN r.from_day AND r.to_day),0)::float8 AS expenses,
          (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=r.id
            AND m.created_at>=r.lo AND m.created_at<r.hi) AS new_members,
          (SELECT count(*)::int FROM forge.memberships m WHERE m.branch_id=r.id AND m.previous_membership_id IS NOT NULL
            AND m.created_at>=r.lo AND m.created_at<r.hi) AS renewals,
          coalesce(sum((SELECT count(*) FROM forge.bookings g WHERE g.class_id=c.id
            AND g.status IN ('booked','attended','no_show'))),0)::int AS booked,
          coalesce(sum(c.capacity),0)::int AS capacity
        FROM forge.classes c WHERE c.branch_id=r.id AND c.status<>'cancelled' AND c.starts_at>=r.lo AND c.starts_at<r.hi
        """;

    /// <summary>The same figures from the daily rollups (branch-admin.ts <c>rollupFigures</c>).</summary>
    private const string RollupFiguresSql = """
        SELECT coalesce(sum(d.check_ins),0)::int AS check_ins, coalesce(sum(d.gross_payments_minor),0)::float8 AS payments,
          coalesce(sum(d.refunds_minor),0)::float8 AS refunds, coalesce(sum(d.expenses_minor),0)::float8 AS expenses,
          coalesce(sum(d.new_members),0)::int AS new_members, coalesce(sum(d.renewals),0)::int AS renewals,
          coalesce(sum(d.class_booked),0)::int AS booked, coalesce(sum(d.class_capacity),0)::int AS capacity
        FROM forge.analytics_daily d WHERE d.branch_id=r.id AND d.day BETWEEN r.from_day AND r.to_day
        """;

    /// <summary>branch-admin.ts <c>overviewSql</c>, up to and after the period's figures.</summary>
    private const string BranchOverviewHead = """
        WITH b AS (
          SELECT b.*, ($1::timestamptz AT TIME ZONE b.time_zone)::date AS today FROM forge.branches b
        ), p AS (
          SELECT b.*,
            CASE $2::text WHEN 'last-30-days' THEN today-29
              WHEN 'last-month' THEN (date_trunc('month',today::timestamp)-interval '1 month')::date
              ELSE date_trunc('month',today::timestamp)::date END AS from_day,
            CASE $2::text WHEN 'last-month' THEN date_trunc('month',today::timestamp)::date-1 ELSE today END AS to_day,
            coalesce((SELECT (s.value->>'renewalWindowDays')::int FROM forge.settings s
              WHERE s.branch_id=b.id AND s.key='policies'),14) AS window_days
          FROM b
        ), r AS (
          SELECT p.*, from_day::timestamp AT TIME ZONE time_zone AS lo, (to_day+1)::timestamp AT TIME ZONE time_zone AS hi FROM p
        )
        SELECT r.id,r.name,r.currency,(r.id=$3),
          (SELECT c.value->>'closedAt' FROM forge.settings c WHERE c.branch_id=r.id AND c.key='closure'),
          r.from_day::text,r.to_day::text,
          (SELECT count(DISTINCT m.member_id)::int FROM forge.memberships m WHERE m.branch_id=r.id AND m.status='active'
            AND m.start_date<=r.today AND m.end_date>=r.today),
          k.check_ins,k.payments,k.refunds,k.expenses,k.new_members,k.renewals,
          (SELECT count(*)::int FROM forge.memberships m WHERE m.branch_id=r.id AND m.status='active'
            AND m.cancel_effective_date IS NULL AND m.end_date BETWEEN r.today AND r.today+r.window_days
            AND NOT EXISTS (SELECT 1 FROM forge.memberships n WHERE n.previous_membership_id=m.id)),
          k.booked,k.capacity,
          (SELECT count(*)::int FROM forge.reconciliation_incidents i WHERE i.branch_id=r.id AND i.status='open')
        FROM r CROSS JOIN LATERAL (
        """;

    private const string BranchOverviewTail = """
        ) k
        ORDER BY r.is_default DESC,r.created_at,r.id
        """;

    private const string OverviewSql = """
        SELECT
          (SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND gym_day=$2::date),
          (SELECT count(DISTINCT member_id)::int FROM forge.attendance WHERE branch_id=$1 AND gym_day=$2::date),
          (SELECT count(DISTINCT member_id)::int FROM forge.memberships WHERE branch_id=$1 AND status='active'
            AND start_date <= $2::date AND end_date >= $2::date),
          (SELECT count(DISTINCT member_id)::int FROM forge.memberships WHERE branch_id=$1 AND status='frozen'),
          (SELECT count(*)::int FROM forge.classes WHERE branch_id=$1 AND status='scheduled'
            AND starts_at >= ($2::date::timestamp AT TIME ZONE $3)
            AND starts_at < (($2::date+1)::timestamp AT TIME ZONE $3)),
          (SELECT count(*)::int FROM forge.classes WHERE branch_id=$1 AND status='scheduled' AND trainer_id IS NULL
            AND starts_at >= ($2::date::timestamp AT TIME ZONE $3)
            AND starts_at < (($2::date+1)::timestamp AT TIME ZONE $3)),
          coalesce((
            SELECT sum(i.total_minor - coalesce(a.allocated, 0))
            FROM forge.invoices i
            LEFT JOIN LATERAL (
              SELECT sum(pa.amount_minor) AS allocated FROM forge.payment_allocations pa
              WHERE pa.branch_id = $1 AND pa.invoice_id = i.id
            ) a ON true
            WHERE i.branch_id = $1 AND i.status IN ('open', 'partially_paid')
          ), 0)::float8,
          (SELECT count(*)::int FROM forge.invoices i
            WHERE i.branch_id = $1 AND i.status IN ('open', 'partially_paid')
              AND i.total_minor > coalesce((
                SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa WHERE pa.branch_id = $1 AND pa.invoice_id = i.id
              ), 0)),
          (SELECT count(*)::int
            FROM forge.memberships r
            JOIN forge.members m ON m.branch_id = $1 AND m.id = r.member_id AND m.status NOT IN ('anonymized', 'inactive')
            WHERE r.branch_id = $1 AND r.status IN ('active', 'expired') AND r.cancel_effective_date IS NULL
              AND r.end_date BETWEEN $2::date - coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
                AND $2::date + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
              AND NOT EXISTS (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id = r.id)
              -- Only the member's last plan counts.
              AND NOT EXISTS (SELECT 1 FROM forge.memberships l WHERE l.branch_id = $1 AND l.member_id = r.member_id
                AND l.status IN ('active', 'expired') AND l.cancel_effective_date IS NULL
                AND (l.end_date > r.end_date OR (l.end_date = r.end_date AND l.id < r.id)))),
          (SELECT count(*)::int FROM forge.plans WHERE branch_id=$1 AND active=true),
          (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status <> 'done' AND due_on < $2::date),
          (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on <= $2::date AND stage NOT IN ('won','lost')),
          (SELECT count(*)::int FROM forge.branches b WHERE $4::bool OR EXISTS
            (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$5))
        """;

    private const string BranchesSql = $"""
        SELECT {BranchColumns}, (b.id=$1),
          CASE WHEN $4::bool THEN (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=b.id AND m.status='active') END,
          CASE WHEN $4::bool THEN (SELECT count(*)::int FROM forge.user_branches ub WHERE ub.branch_id=b.id) END,
          b.address,b.upi_vpa,b.upi_payee_name,{ClosedAtColumn},{OnlinePaymentsColumn}
        FROM forge.branches b WHERE $2::bool OR EXISTS
          (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$3)
        ORDER BY b.is_default DESC,b.created_at,b.id
        """;

    private const string AuditSql = """
        SELECT e.id,occurred_at,actor_user_id,u.display_name,actor_role,action,entity_type,entity_id,metadata::text,request_id
        FROM forge.audit_events e LEFT JOIN forge.users u ON u.id=e.actor_user_id
        WHERE branch_id=$1 AND ($2::text IS NULL OR actor_user_id=$2)
          AND ($3::text IS NULL OR entity_type=$3)
          AND ($4::date IS NULL OR (occurred_at AT TIME ZONE $6)::date >= $4)
          AND ($5::date IS NULL OR (occurred_at AT TIME ZONE $6)::date <= $5)
          AND ($7::text IS NULL OR (action||' '||entity_type||' '||entity_id) ILIKE $7)
          AND ($8::timestamptz IS NULL OR (occurred_at, e.id) < ($8::timestamptz, $9::text))
        ORDER BY occurred_at DESC,e.id DESC LIMIT $10
        """;

    private const string WriteSettingSql = """
        INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
        VALUES ($1,$2,$3::jsonb,1,$4,now())
        ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value,version=settings.version+1,
          updated_by=excluded.updated_by,updated_at=excluded.updated_at
        """;

    public async Task<OverviewCounts> OverviewAsync(
        string branchId, string today, string timeZone, bool owner, string userId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            OverviewSql,
            [branchId, today, timeZone, owner, userId],
            row => new OverviewCounts(
                row.GetInt32(0), row.GetInt32(1), row.GetInt32(2), row.GetInt32(3), row.GetInt32(4), row.GetInt32(5), row.GetDouble(6),
                row.GetInt32(7), row.GetInt32(8), row.GetInt32(9), row.GetInt32(10), row.GetInt32(11), row.GetInt32(12)),
            cancellationToken).ConfigureAwait(false))!;

    public Task<IReadOnlyList<BranchSummary>> BranchesAsync(
        string currentBranchId, bool owner, string userId, bool counts, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            BranchesSql,
            [currentBranchId, owner, userId, counts],
            ReadBranchSummary,
            cancellationToken);

    public Task<BranchSummary?> BranchSummaryAsync(string branchId, string currentBranchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(BranchSummarySql, [branchId, currentBranchId], ReadBranchSummary, cancellationToken);

    public async Task<bool> OtherOpenBranchAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            SELECT 1 FROM forge.branches b WHERE b.id<>$1 AND NOT EXISTS
              (SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure') LIMIT 1
            """,
            [branchId],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public async Task<List<BranchHistoryItem>> BranchHistoryAsync(
        string branchId, IReadOnlyCollection<string> actions, AuditCursor? after, int take, CancellationToken cancellationToken) =>
    [
        .. await sql.QueryAsync(
            BranchHistorySql,
            [branchId, actions.ToArray(), after is null ? null : JsTimestamp.Parse(after.OccurredAt), after?.Id, take],
            row => new BranchHistoryItem(
                row.GetString(0), JsTimestamp.Format(row.GetFieldValue<Instant>(1)), row.GetString(2), NullableString(row, 3), row.GetString(4), row.GetString(5)),
            cancellationToken).ConfigureAwait(false),
    ];

    public Task<IReadOnlyList<BranchOverviewItem>> BranchOverviewAsync(
        Instant now, string period, string currentBranchId, bool rollups, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"{BranchOverviewHead}\n{(rollups ? RollupFiguresSql : LiveFiguresSql)}\n{BranchOverviewTail}",
            [now, period, currentBranchId],
            row => new BranchOverviewItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetBoolean(3), NullableString(row, 4), row.GetString(5), row.GetString(6),
                row.GetInt32(7), row.GetInt32(8), row.GetDouble(9), row.GetDouble(10), row.GetDouble(11), row.GetInt32(12), row.GetInt32(13),
                row.GetInt32(14), row.GetInt32(15), row.GetInt32(16), row.GetInt32(17)),
            cancellationToken);

    public async Task<Instant?> RollupsAsOfAsync(Instant now, CancellationToken cancellationToken)
    {
        var asOf = await sql.QueryAsync(
            """
            SELECT CASE WHEN bool_and(s.last_run_at IS NOT NULL AND s.last_run_at>=$1::timestamptz-interval '90 minutes')
              THEN min(s.watermark) END
            FROM forge.branches b LEFT JOIN forge.analytics_rollup_state s ON s.branch_id=b.id
            """,
            [now],
            row => row.IsDBNull(0) ? (Instant?)null : row.GetFieldValue<Instant>(0),
            cancellationToken).ConfigureAwait(false);
        return asOf.Count == 0 ? null : asOf[0];
    }

    public Task<BranchInfo?> BranchAsync(string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<BranchInfo>(
            $"SELECT {BranchColumns} FROM forge.branches b WHERE b.id=$1{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [branchId],
            row => new BranchInfo(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6),
                row.GetInt32(7)),
            cancellationToken);

    public async Task<bool> BranchNameTakenAsync(string name, string? exceptId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.branches WHERE lower(name)=lower($1) AND ($2::text IS NULL OR id<>$2)", [name, exceptId], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public async Task<bool> HasFinancialRecordsAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            SELECT EXISTS (SELECT 1 FROM forge.invoices WHERE branch_id=$1)
               OR EXISTS (SELECT 1 FROM forge.payments WHERE branch_id=$1)
            """,
            [branchId],
            row => row.GetBoolean(0),
            cancellationToken).ConfigureAwait(false);

    public Task LockAsync(string key, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext($1::text))", [key], cancellationToken);

    public Task InsertBranchAsync(string id, BranchValues values, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(values);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,false,1,$7)
            """,
            [id, values.Name, values.TimeZone, values.Currency, values.DefaultCountryCode, values.FinancialYearStartMonth, createdAt],
            cancellationToken);
    }

    public async Task<BranchProfile> BranchProfileAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                "SELECT b.address,b.upi_vpa,b.upi_payee_name FROM forge.branches b WHERE b.id=$1",
                [branchId],
                row => new BranchProfile(NullableString(row, 0), NullableString(row, 1), NullableString(row, 2)),
                cancellationToken)
            .ConfigureAwait(false) ?? BranchProfile.Empty;

    public Task UpdateBranchAsync(string id, BranchValues values, BranchProfile profile, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(values);
        ArgumentNullException.ThrowIfNull(profile);
        return sql.ExecuteAsync(
            """
            UPDATE forge.branches SET name=$2,time_zone=$3,currency=$4,default_country_code=$5,
              financial_year_start_month=$6,address=$7,upi_vpa=$8,upi_payee_name=$9,version=version+1 WHERE id=$1
            """,
            [id, values.Name, values.TimeZone, values.Currency, values.DefaultCountryCode, values.FinancialYearStartMonth,
                profile.Address, profile.UpiVpa, profile.UpiPayeeName],
            cancellationToken);
    }

    public async Task<int> SeedBranchAsync(
        string branchId, string fromBranchId, string userId, string defaultPoliciesJson, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            SELECT $1,key,value,1,$3,now() FROM forge.settings WHERE branch_id=$2 AND key IN ('policies','workspace_preferences')
            """,
            [branchId, fromBranchId, userId],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            VALUES ($1,'policies',$2::jsonb,1,$3,now()) ON CONFLICT DO NOTHING
            """,
            [branchId, defaultPoliciesJson, userId],
            cancellationToken).ConfigureAwait(false);
        return await sql.ExecuteAsync(
            "INSERT INTO forge.user_branches (branch_id,user_id) SELECT $1,id FROM forge.users WHERE role='owner' AND status='active'",
            [branchId],
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyDictionary<string, string>> SettingsAsync(
        string branchId, IReadOnlyCollection<string> keys, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
            "SELECT key,value::text FROM forge.settings WHERE branch_id=$1 AND key=ANY($2::text[])",
            [branchId, keys.ToArray()],
            row => (Key: row.GetString(0), Value: row.GetString(1)),
            cancellationToken).ConfigureAwait(false);
        return rows.ToDictionary(r => r.Key, r => r.Value, StringComparer.Ordinal);
    }

    public Task WriteSettingAsync(string branchId, string key, string valueJson, string userId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(WriteSettingSql, [branchId, key, valueJson, userId], cancellationToken);

    public async Task<bool> DeleteSettingAsync(string branchId, string key, CancellationToken cancellationToken) =>
        await sql.ExecuteAsync("DELETE FROM forge.settings WHERE branch_id=$1 AND key=$2", [branchId, key], cancellationToken).ConfigureAwait(false) > 0;

    public async Task<ConnectorStates> ConnectorsAsync(string branchId, CancellationToken cancellationToken)
    {
        var biometric = await sql.QuerySingleAsync(
            "SELECT enabled, last_error, last_tested_at FROM forge.biometric_connectors WHERE branch_id=$1",
            [branchId],
            row => new ConnectorState(row.GetBoolean(0), NullableString(row, 1), NullableInstant(row, 2), NullableInstant(row, 2)),
            cancellationToken).ConfigureAwait(false);
        var providers = await sql.QueryAsync(
            "SELECT category, enabled, last_error, last_verified_at FROM forge.provider_connectors WHERE branch_id=$1",
            [branchId],
            row => (Category: row.GetString(0), State: new ConnectorState(row.GetBoolean(1), NullableString(row, 2), NullableInstant(row, 3))),
            cancellationToken).ConfigureAwait(false);
        return new ConnectorStates(biometric, providers.ToDictionary(p => p.Category, p => p.State, StringComparer.Ordinal));
    }

    public async Task<List<AuditEventItem>> AuditAsync(AuditFilter filter, AuditCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        return
        [
            .. await sql.QueryAsync(
                AuditSql,
                [
                    filter.BranchId, filter.ActorUserId, filter.EntityType, filter.FromDay, filter.ToDay, filter.TimeZone, filter.Pattern,
                    after is null ? null : JsTimestamp.Parse(after.OccurredAt), after?.Id, take,
                ],
                row => new AuditEventItem(
                    row.GetString(0), JsTimestamp.Format(row.GetFieldValue<Instant>(1)), NullableString(row, 2), NullableString(row, 3), row.GetString(4),
                    row.GetString(5), row.GetString(6), row.GetString(7), row.GetString(8), row.GetString(9)),
                cancellationToken).ConfigureAwait(false),
        ];
    }

    private static BranchSummary ReadBranchSummary(DbDataReader row) =>
        new(
            row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6),
            row.GetInt32(7), row.GetBoolean(8), row.IsDBNull(9) ? null : row.GetInt32(9), row.IsDBNull(10) ? null : row.GetInt32(10),
            NullableString(row, 11), NullableString(row, 12), NullableString(row, 13), NullableString(row, 14), row.GetBoolean(15));

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? NullableInstant(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
