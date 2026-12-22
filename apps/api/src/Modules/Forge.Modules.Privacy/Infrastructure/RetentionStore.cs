using System.Globalization;
using Forge.Application.Abstractions;
using Forge.Modules.Privacy.Application.Retention;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Privacy.Infrastructure;

/// <summary>The query of the former <c>forge.retention_candidates</c>, with the date cutoff passed in.</summary>
internal sealed class RetentionStore(ISqlExecutor sql) : IRetentionStore
{
    /// <summary>The body of <c>forge.retention_candidates($1 branch, $2 cutoff)</c>, with its output column names.</summary>
    internal const string CandidatesSql = """
        SELECT m.id AS member_id,m.member_code::text AS member_code,m.first_name||' '||m.last_name AS display_name,
          membership.last_end::text AS last_end,assessments.total AS assessment_count,
          EXISTS (SELECT 1 FROM forge.legal_holds h WHERE h.branch_id=$1 AND h.member_id=m.id AND h.active) AS legal_hold
        FROM forge.members m
        CROSS JOIN LATERAL (
          SELECT max(s.end_date) AS last_end, coalesce(bool_or(s.status IN ('active','frozen','scheduled')),false) AS current
          FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=m.id
        ) membership
        JOIN (SELECT a.member_id,count(*)::int AS total FROM forge.assessments a
          WHERE a.branch_id=$1 AND a.deleted_at IS NULL GROUP BY a.member_id) assessments ON assessments.member_id=m.id
        WHERE m.branch_id=$1 AND NOT membership.current
          AND (membership.last_end IS NULL OR membership.last_end <= $2::date)
        """;

    private const string ListSql = CandidatesSql + "\nORDER BY m.id";

    public async Task<IReadOnlyList<RetentionCandidate>> ListAsync(string branchId, LocalDate lastEndCutoff, CancellationToken cancellationToken) =>
        await sql.QueryAsync(
            ListSql,
            [branchId, lastEndCutoff.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)],
            row => new RetentionCandidate(
                row.GetString(0),
                row.GetString(1),
                row.GetString(2),
                row.IsDBNull(3) ? null : GymCalendar.ParseDate(row.GetString(3)),
                row.GetInt32(4),
                row.GetBoolean(5)),
            cancellationToken).ConfigureAwait(false);
}
