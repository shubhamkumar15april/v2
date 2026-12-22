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
          (SELECT count(*)::int FROM forge.members m
            WHERE m.branch_id = $1 AND m.status <> 'anonymized' AND EXISTS (
              SELECT 1 FROM (
                SELECT s.id, s.end_date FROM forge.memberships s
                WHERE s.branch_id = $1 AND s.member_id = m.id
                  AND s.status IN ('active', 'expired') AND s.cancel_effective_date IS NULL
                ORDER BY s.end_date DESC, s.id LIMIT 1
              ) r
              WHERE abs(r.end_date - $2::date) <= coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
                AND NOT EXISTS (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id = r.id)
            )),
          (SELECT count(*)::int FROM forge.plans WHERE branch_id=$1 AND active=true),
          (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status <> 'done' AND due_on < $2::date),
          (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on <= $2::date AND stage NOT IN ('won','lost')),
          (SELECT count(*)::int FROM forge.branches b WHERE $4::bool OR EXISTS
            (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$5))
        """;

    private const string BranchesSql = $"""
        SELECT {BranchColumns}, (b.id=$1),
          (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=b.id AND m.status='active'),
          (SELECT count(*)::int FROM forge.user_branches ub WHERE ub.branch_id=b.id)
        FROM forge.branches b WHERE $2::bool OR EXISTS
          (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$3)
        ORDER BY b.is_default DESC,b.created_at,b.id
        """;

    private const string AuditSql = """
        SELECT id,occurred_at,actor_user_id,actor_role,action,entity_type,entity_id,metadata::text,request_id
        FROM forge.audit_events WHERE branch_id=$1 AND ($2::text IS NULL OR actor_user_id=$2)
          AND ($3::text IS NULL OR entity_type=$3)
          AND ($4::date IS NULL OR (occurred_at AT TIME ZONE $6)::date >= $4)
          AND ($5::date IS NULL OR (occurred_at AT TIME ZONE $6)::date <= $5)
          AND ($7::text IS NULL OR (action||' '||entity_type||' '||entity_id) ILIKE $7)
          AND ($8::timestamptz IS NULL OR (occurred_at, id) < ($8::timestamptz, $9::text))
        ORDER BY occurred_at DESC,id DESC LIMIT $10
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

    public Task<IReadOnlyList<BranchSummary>> BranchesAsync(string currentBranchId, bool owner, string userId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            BranchesSql,
            [currentBranchId, owner, userId],
            row => new BranchSummary(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6),
                row.GetInt32(7), row.GetBoolean(8), row.GetInt32(9), row.GetInt32(10)),
            cancellationToken);

    public Task<BranchInfo?> BranchAsync(string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<BranchInfo>(
            $"SELECT {BranchColumns} FROM forge.branches b WHERE b.id=$1{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [branchId],
            row => new BranchInfo(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6),
                row.GetInt32(7)),
            cancellationToken);

    public async Task<bool> BranchNameTakenAsync(string name, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.branches WHERE lower(name)=lower($1)", [name], _ => true, cancellationToken)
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

    public Task UpdateBranchAsync(string id, BranchValues values, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(values);
        return sql.ExecuteAsync(
            """
            UPDATE forge.branches SET name=$2,time_zone=$3,currency=$4,default_country_code=$5,
              financial_year_start_month=$6,version=version+1 WHERE id=$1
            """,
            [id, values.Name, values.TimeZone, values.Currency, values.DefaultCountryCode, values.FinancialYearStartMonth],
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
        var biometric = await sql.QuerySingleAsync<(bool, string?)?>(
            "SELECT enabled, last_error FROM forge.biometric_connectors WHERE branch_id=$1",
            [branchId],
            row => (row.GetBoolean(0), NullableString(row, 1)),
            cancellationToken).ConfigureAwait(false);
        var providers = await sql.QueryAsync(
            "SELECT category, enabled, last_error FROM forge.provider_connectors WHERE branch_id=$1",
            [branchId],
            row => (Category: row.GetString(0), State: (row.GetBoolean(1), NullableString(row, 2))),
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
                    row.GetString(0), JsTimestamp.Format(row.GetFieldValue<Instant>(1)), NullableString(row, 2), row.GetString(3),
                    row.GetString(4), row.GetString(5), row.GetString(6), row.GetString(7), row.GetString(8)),
                cancellationToken).ConfigureAwait(false),
        ];
    }

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
