using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary><c>GET /announcements</c> (operations.ts): any signed-in role, newest first with signed keyset cursors; visibility is decided in SQL.</summary>
public sealed class ListAnnouncements(ICurrentSession currentSession, IKeysetCursorCodec cursors, IAnnouncementStore store)
{
    public async Task<AnnouncementPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var session = currentSession.Require();
        var pageSize = Input.Limit(query.Get("limit"), 100);
        var filterKey = cursors.FilterKey("announcements");
        var after = cursors.Decode<AnnouncementCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListVisibleAsync(session.BranchId, session.Role, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new AnnouncementCursor(row.PublishAt, row.Id));
        return new AnnouncementPage(page.Items, page.NextCursor);
    }
}
