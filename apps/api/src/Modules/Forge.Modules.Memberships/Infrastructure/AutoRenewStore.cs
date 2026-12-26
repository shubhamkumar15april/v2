using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Application.Writes;
using Forge.SharedKernel.Common;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Memberships.Infrastructure;

/// <summary>SQL from memberships.ts (auto-renew flag) and renewals.ts (auto-renew run).</summary>
internal sealed class AutoRenewStore(ISqlExecutor sql) : IAutoRenewStore
{
    private const string DueSql = """
        SELECT s.id,s.member_id,s.end_date::text,
          (SELECT v2.id FROM forge.plan_versions v2 JOIN forge.plans p ON p.id=v2.plan_id
            WHERE v2.plan_id=v.plan_id AND p.active ORDER BY v2.version_no DESC LIMIT 1)
        FROM forge.memberships s
        JOIN forge.plan_versions v ON v.id=s.plan_version_id
        JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
        WHERE s.branch_id=$1 AND s.auto_renew AND s.status='active' AND s.cancel_effective_date IS NULL
          AND m.status<>'anonymized'
          AND s.end_date BETWEEN $2::date AND $2::date + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings
            WHERE branch_id=$1 AND key='policies'),14)
          AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id)
          AND NOT EXISTS (SELECT 1 FROM forge.member_suspensions sp
            WHERE sp.branch_id=s.branch_id AND sp.member_id=s.member_id AND sp.lifted_at IS NULL)
        ORDER BY s.end_date,s.id LIMIT 100
        """;

    public Task<AutoRenewState?> LockAsync(string branchId, string membershipId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,status,auto_renew FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [membershipId, branchId],
            row => (AutoRenewState?)new AutoRenewState(row.GetString(0), row.GetString(1), row.GetBoolean(2)),
            cancellationToken);

    public Task SetAsync(string membershipId, bool autoRenew, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.memberships SET auto_renew=$2 WHERE id=$1", [membershipId, autoRenew], cancellationToken);

    public Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT b.id FROM forge.branches b
            WHERE NOT EXISTS (SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')
              AND EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=b.id AND s.status='active'
                AND s.auto_renew AND s.cancel_effective_date IS NULL
                AND s.end_date BETWEEN (now() AT TIME ZONE b.time_zone)::date AND (now() AT TIME ZONE b.time_zone)::date
                  + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=b.id AND key='policies'),14)
                AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id))
            ORDER BY random()
            """,
            [],
            row => row.GetString(0),
            cancellationToken);

    public Task<IReadOnlyList<AutoRenewCandidate>> DueAsync(string branchId, LocalDate today, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            DueSql,
            [branchId, LocalDatePattern.Iso.Format(today)],
            row => new AutoRenewCandidate(row.GetString(0), row.GetString(1), GymCalendar.ParseDate(row.GetString(2)), row.IsDBNull(3) ? null : row.GetString(3)),
            cancellationToken);
}
