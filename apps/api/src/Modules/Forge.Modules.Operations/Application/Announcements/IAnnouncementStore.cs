using NodaTime;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>Persistence port for announcements; implemented with the BFF's SQL in Infrastructure.</summary>
public interface IAnnouncementStore
{
    /// <summary>Announcements the role may see in the branch, newest first (management sees all, including drafts).</summary>
    Task<IReadOnlyList<AnnouncementItem>> ListVisibleAsync(string branchId, string role, int limit, CancellationToken cancellationToken);

    /// <summary>Locks and returns the announcement for an edit, or null when it is not in the branch.</summary>
    Task<AnnouncementForUpdate?> LockAsync(string id, string branchId, CancellationToken cancellationToken);

    Task InsertAsync(NewAnnouncement announcement, CancellationToken cancellationToken);

    Task UpdateAsync(string id, string title, string body, Instant? expiresAt, CancellationToken cancellationToken);
}

public sealed record AnnouncementForUpdate(string Id, string Title, string Body, Instant? ExpiresAt, int Version, Instant PublishAt);

public sealed record NewAnnouncement(
    string Id,
    string BranchId,
    string Title,
    string Body,
    string Audience,
    Instant PublishAt,
    Instant? ExpiresAt,
    string CreatedBy,
    Instant CreatedAt);
