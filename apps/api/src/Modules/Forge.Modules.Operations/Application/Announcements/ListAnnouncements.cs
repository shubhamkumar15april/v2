using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary><c>GET /announcements</c> (operations.ts): any signed-in role; visibility is decided in SQL.</summary>
public sealed class ListAnnouncements(ICurrentSession currentSession, IAnnouncementStore store)
{
    public async Task<AnnouncementPage> ExecuteAsync(string? limit, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var items = await store.ListVisibleAsync(session.BranchId, session.Role, Input.Limit(limit, 100), cancellationToken)
            .ConfigureAwait(false);
        return new AnnouncementPage(items, null);
    }
}
