using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>GET /trainers</c> (desk): by name, with signed keyset cursors.</summary>
public sealed class ListTrainers(ICurrentSession currentSession, IKeysetCursorCodec cursors, ITrainerStore store)
{
    public async Task<TrainerPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var pageSize = Input.Limit(query.Get("limit"), 100);
        var filterKey = cursors.FilterKey("trainers");
        var after = cursors.Decode<TrainerCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(session.BranchId, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new TrainerCursor(row.Name, row.Id));
        return new TrainerPage(page.Items, page.NextCursor);
    }
}
