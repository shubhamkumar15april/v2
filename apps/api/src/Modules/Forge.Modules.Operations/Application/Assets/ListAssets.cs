using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Assets;

/// <summary><c>GET /assets</c> (owner, manager, trainer): by asset tag, up to 200, not paginated.</summary>
public sealed class ListAssets(ICurrentSession currentSession, IAssetStore store)
{
    public async Task<AssetPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var session = currentSession.Require();
        var items = await store.ListAsync(session.BranchId, Input.Limit(query.Get("limit"), 100, 200), cancellationToken).ConfigureAwait(false);
        return new AssetPage(items, null);
    }
}
