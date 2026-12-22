using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>GET /trainers</c> (desk): by name, up to 100, not paginated (<c>nextCursor</c> is always null).</summary>
public sealed class ListTrainers(ICurrentSession currentSession, ITrainerStore store)
{
    public async Task<TrainerPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var items = await store.ListAsync(session.BranchId, Input.Limit(query.Get("limit"), 100), cancellationToken).ConfigureAwait(false);
        return new TrainerPage(items, null);
    }
}
