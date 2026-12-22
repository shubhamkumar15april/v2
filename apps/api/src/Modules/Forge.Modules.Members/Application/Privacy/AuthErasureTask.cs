using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Members.Application.Privacy;

/// <summary>
/// Forge.Worker job <c>forge-auth-erasure</c> (every 10 minutes): retries the portal identity removals that failed
/// inline during anonymize/delete (the request answered 503 and kept the <c>auth_erasure_tasks</c> row). Oldest
/// first, 50 per pass; a task row is deleted only once the identity is gone. The pass stops at the first
/// "unavailable" answer, so an outage or a missing identity-service configuration does not hammer the service.
/// </summary>
public sealed class AuthErasureTask(IMembersStore store, IAuthIdentityEraser identities, ILogger<AuthErasureTask> logger) : IRecurringTask
{
    public const string JobId = "forge-auth-erasure";

    private const int BatchSize = 50;

    public string Id => JobId;

    public string Cron => "*/10 * * * *";

    public string Queue => "privacy";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var erased = 0;
        foreach (var task in await store.PendingErasureTasksAsync(BatchSize, cancellationToken).ConfigureAwait(false))
        {
            if (!await identities.DeleteUserAsync(task.AuthUserId, cancellationToken).ConfigureAwait(false))
            {
                logger.LogWarning("Identity service unavailable after {Erased} erasure(s); the remaining tasks stay queued", erased);
                break;
            }

            await store.CompleteErasureTaskAsync(task.AuthUserId, task.MemberId, cancellationToken).ConfigureAwait(false);
            erased += 1;
        }

        return erased;
    }
}
