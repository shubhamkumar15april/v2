using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Inventory;

/// <summary><c>GET /inventory</c> (desk roles): items by name with computed stock and signed keyset cursors.</summary>
public sealed class ListInventory(ICurrentSession currentSession, IKeysetCursorCodec cursors, IInventoryStore store)
{
    public async Task<InventoryPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("q", "cursor", "limit");
        var session = currentSession.Require();
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"), 100);
        var filterKey = cursors.FilterKey("inventory", pattern);
        var after = cursors.Decode<InventoryCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(session.BranchId, pattern, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new InventoryCursor(row.Name, row.Id));
        return new InventoryPage(page.Items, page.NextCursor);
    }
}
