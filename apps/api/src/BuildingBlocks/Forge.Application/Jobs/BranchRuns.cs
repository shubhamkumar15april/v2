using Forge.Application.Abstractions;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Application.Jobs;

/// <summary>
/// Runs a job's work for several branches side by side (<c>inTurns()</c> in scheduled-jobs.ts), so one branch whose gateway
/// is slow holds up only its own turn. Each branch gets its own scope, and with it its own database session.
/// </summary>
public sealed class BranchRuns(IServiceScopeFactory scopes)
{
    /// <summary>Few on purpose: a job must leave the database to the people at the desks.</summary>
    public const int AtOnce = 3;

    /// <summary>
    /// Adds up what <paramref name="run"/> returns. It handles its own failures: one that escapes stops the whole run.
    /// </summary>
    public async Task<int> RunAsync<TService, TBranch>(
        IEnumerable<TBranch> branches, Func<TBranch, string> branchOf, Func<TService, TBranch, CancellationToken, Task<int>> run, CancellationToken cancellationToken)
        where TService : notnull
    {
        ArgumentNullException.ThrowIfNull(branchOf);
        ArgumentNullException.ThrowIfNull(run);
        var total = 0;
        await Parallel.ForEachAsync(
            branches,
            new ParallelOptions { MaxDegreeOfParallelism = AtOnce, CancellationToken = cancellationToken },
            async (branch, ct) =>
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<IDataScope>().LimitToAsync(DataScope.ForBranch(branchOf(branch)), ct).ConfigureAwait(false);
                var done = await run(scope.ServiceProvider.GetRequiredService<TService>(), branch, ct).ConfigureAwait(false);
                Interlocked.Add(ref total, done);
            }).ConfigureAwait(false);
        return total;
    }
}
