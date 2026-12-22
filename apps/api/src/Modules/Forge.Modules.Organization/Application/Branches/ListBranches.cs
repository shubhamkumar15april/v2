using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>GET /branches (any session): owners see every branch, others the branches they are assigned to.</summary>
public sealed class ListBranches(ICurrentSession currentSession, IOrganizationStore store)
{
    public async Task<BranchList> ExecuteAsync(CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var items = await store.BranchesAsync(actor.BranchId, actor.Role == Roles.Owner, actor.UserId, cancellationToken).ConfigureAwait(false);
        return new BranchList(actor.BranchId, items);
    }
}
