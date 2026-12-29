using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>GET /branches (any session): owners see every branch, others the branches they are
/// assigned to. The member and staff counts are for the desk, and only with <c>counts=true</c>: the shell reads this
/// list on every page load and does not show them.</summary>
public sealed class ListBranches(ICurrentSession currentSession, IOrganizationStore store)
{
    public async Task<BranchList> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var actor = currentSession.Require();
        var counts = actor.Can(Permissions.DeskView) && string.Equals(query.Get("counts"), "true", StringComparison.Ordinal);
        var items = await store.BranchesAsync(actor.BranchId, actor.Role == Roles.Owner && !actor.Access.Mode.ManagesAssignments, actor.UserId, counts, cancellationToken)
            .ConfigureAwait(false);
        return new BranchList(actor.BranchId, items);
    }
}
