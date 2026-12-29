using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.SharedKernel.Access;

namespace Forge.Modules.Identity.Application;

/// <summary>
/// Forge.Worker job <c>forge-expired-roles</c> (every 5 minutes): ends the roles whose last day is over
/// (<c>endExpiredRoles()</c> in features/organization.ts). They stopped counting at that moment already; this makes the
/// account, its branches and its sessions follow.
/// </summary>
public sealed class ExpiredRolesTask(
    IAccessStore store,
    IIdentityStore identities,
    IRoleAssignments assignments,
    IDatabaseSchema schema,
    PermissionMode mode,
    IUnitOfWork unitOfWork,
    IAuditWriter audit) : IRecurringTask
{
    public const string JobId = "forge-expired-roles";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "critical";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        if (!mode.ManagesAssignments || !await schema.HasColumnAsync("forge.role_assignments", "expires_at", cancellationToken).ConfigureAwait(false))
        {
            return 0;
        }

        var ended = 0;
        foreach (var id in await store.ExpiredAssignmentsAsync(cancellationToken).ConfigureAwait(false))
        {
            ended += await unitOfWork.InTransactionAsync(tx => EndAsync(id, tx), cancellationToken).ConfigureAwait(false) ? 1 : 0;
        }

        return ended;
    }

    private async Task<bool> EndAsync(string id, CancellationToken ct)
    {
        await store.LockAsync("forge-active-owners", ct).ConfigureAwait(false);
        if (await store.LockExpiredAsync(id, ct).ConfigureAwait(false) is not { } row)
        {
            return false;
        }

        var home = await identities.AccountActorAsync(row.UserId, ct).ConfigureAwait(false);
        await assignments.EndAsync([id], by: null, ct).ConfigureAwait(false);
        await assignments.AccountLikeAssignmentsAsync(row.UserId, ct).ConfigureAwait(false);
        await store.CloseAccessAsync(row.OrganizationId, row.UserId, ct).ConfigureAwait(false);
        if ((row.BranchId ?? home?.BranchId) is { } branchId)
        {
            await audit.WriteAsync(
                    "role.expired", "user", row.UserId,
                    new Dictionary<string, object?> { ["targetUserId"] = row.UserId, ["role"] = row.Role, ["branchId"] = row.BranchId },
                    AuditActor.System(branchId), ct)
                .ConfigureAwait(false);
        }

        return true;
    }
}
