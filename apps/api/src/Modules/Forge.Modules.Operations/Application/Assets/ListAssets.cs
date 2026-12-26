using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Assets;

/// <summary><c>GET /assets</c> (owner, manager, trainer): by asset tag, with signed keyset cursors.</summary>
public sealed class ListAssets(ICurrentSession currentSession, IKeysetCursorCodec cursors, IAssetStore store)
{
    public async Task<AssetPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("assets");
        var after = cursors.Decode<AssetCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(session.BranchId, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new AssetCursor(row.AssetTag, row.Id));
        return new AssetPage(page.Items, page.NextCursor);
    }
}
