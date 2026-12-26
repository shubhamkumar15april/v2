using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary><c>GET /plans</c> (desk): by name with all versions, with signed keyset cursors.</summary>
public sealed class ListPlans(ICurrentSession currentSession, IKeysetCursorCodec cursors, IPlanStore store)
{
    public async Task<PlanPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var pageSize = Input.Limit(query.Get("limit"), 100);
        var filterKey = cursors.FilterKey("plans");
        var after = cursors.Decode<PlanCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(session.BranchId, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new PlanCursor(row.Name, row.Id));
        return new PlanPage(page.Items, page.NextCursor);
    }
}
