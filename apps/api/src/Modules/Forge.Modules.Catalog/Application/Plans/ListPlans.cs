using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary><c>GET /plans</c> (desk): by name with all versions, up to 100, not paginated.</summary>
public sealed class ListPlans(ICurrentSession currentSession, IPlanStore store)
{
    public async Task<PlanPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var items = await store.ListAsync(session.BranchId, Input.Limit(query.Get("limit"), 100), cancellationToken).ConfigureAwait(false);
        return new PlanPage(items, null);
    }
}
