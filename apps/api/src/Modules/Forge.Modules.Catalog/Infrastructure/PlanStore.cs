using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modules.Catalog.Application.Plans;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Catalog.Infrastructure;

/// <summary>SQL from catalog.ts (plans and price versions).</summary>
internal sealed class PlanStore(ISqlExecutor sql) : IPlanStore
{
    private const string PlanFields = "id,name,description,active,version";

    private const string VersionFields = """
        v.id,v.version_no AS "versionNo",v.duration_days AS "durationDays",
          v.price_minor::float8 AS "priceMinor",v.currency,v.freeze_allowed AS "freezeAllowed",
          v.max_freeze_days AS "maxFreezeDays",v.effective_from AS "effectiveFrom"
        """;

    private static readonly string ListSql = $"""
        SELECT p.id,p.name,p.description,p.active,p.version,
          coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."versionNo") FROM
            (SELECT {VersionFields} FROM forge.plan_versions v WHERE v.plan_id=p.id) r),'[]') AS versions
        FROM forge.plans p WHERE p.branch_id=$1 ORDER BY p.name,p.id LIMIT $2
        """;

    private const string InsertSql = """
        INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
        """;

    private const string InsertVersionSql = """
        INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10)
        """;

    public Task<IReadOnlyList<PlanListItem>> ListAsync(string branchId, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            ListSql,
            [branchId, limit],
            row =>
            {
                using var versions = JsonDocument.Parse(row.GetString(5));
                return new PlanListItem(
                    row.GetString(0), row.GetString(1), row.GetString(2), row.GetBoolean(3), row.GetInt32(4), versions.RootElement.Clone());
            },
            cancellationToken);

    public Task<PlanRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {PlanFields} FROM forge.plans WHERE id=$1 AND branch_id=$2{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [id, branchId],
            MapPlan,
            cancellationToken);

    public Task<IReadOnlyList<PlanVersionItem>> ListVersionsAsync(string planId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {VersionFields} FROM forge.plan_versions v WHERE v.plan_id=$1 ORDER BY v.version_no",
            [planId],
            row => new PlanVersionItem(
                row.GetString(0),
                row.GetInt32(1),
                row.GetInt32(2),
                row.GetDouble(3),
                row.GetString(4),
                row.GetBoolean(5),
                row.GetInt32(6),
                LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(7))),
            cancellationToken);

    public async Task<int> LatestVersionNoAsync(string planId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                "SELECT coalesce(max(version_no),0) AS number FROM forge.plan_versions WHERE plan_id=$1",
                [planId],
                row => row.GetInt32(0),
                cancellationToken)
            .ConfigureAwait(false);

    public Task InsertAsync(PlanRecord plan, string branchId, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(plan);
        return sql.ExecuteAsync(InsertSql, [plan.Id, branchId, plan.Name, plan.Description, plan.Active, plan.Version, createdAt], cancellationToken);
    }

    public Task InsertVersionAsync(PlanVersionCreated version, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(version);
        return sql.ExecuteAsync(
            InsertVersionSql,
            [
                version.Id, version.PlanId, version.VersionNo, version.DurationDays, version.PriceMinor, version.Currency,
                version.FreezeAllowed, version.MaxFreezeDays, version.EffectiveFrom, createdAt,
            ],
            cancellationToken);
    }

    public Task UpdateAsync(string id, string name, string description, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.plans SET name=$2,description=$3,version=version+1 WHERE id=$1", [id, name, description], cancellationToken);

    public Task ArchiveAsync(string id, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.plans SET active=false,version=version+1 WHERE id=$1", [id], cancellationToken);

    private static PlanRecord MapPlan(DbDataReader row) =>
        new(row.GetString(0), row.GetString(1), row.GetString(2), row.GetBoolean(3), row.GetInt32(4));
}
