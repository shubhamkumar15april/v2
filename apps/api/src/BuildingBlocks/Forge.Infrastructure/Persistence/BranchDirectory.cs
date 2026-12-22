using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Persistence;

/// <summary>Port of <c>branch()</c> in features/branches.ts (branch-scoped by the session).</summary>
internal sealed class BranchDirectory(ISqlExecutor sql, ICurrentSession currentSession) : IBranchDirectory
{
    private const string BranchSql = """
        SELECT b.id,b.name,b.time_zone,b.currency,b.default_country_code,b.financial_year_start_month,b.is_default,b.version
        FROM forge.branches b WHERE b.id=$1
        """;

    public async Task<BranchInfo> CurrentAsync(CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            BranchSql,
            [currentSession.Require().BranchId],
            row => new BranchInfo(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4),
                row.GetInt32(5), row.GetBoolean(6), row.GetInt32(7)),
            cancellationToken).ConfigureAwait(false)
        ?? throw Problem.Missing("Branch not found.");
}
