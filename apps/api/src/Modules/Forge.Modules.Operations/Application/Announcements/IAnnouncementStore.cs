using NodaTime;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>Persistence port for announcements; implemented with the BFF's SQL in Infrastructure.</summary>
public interface IAnnouncementStore
{
    /// <summary>Announcements the role may see in the branch, newest first (management sees all, including drafts).</summary>
    Task<IReadOnlyList<AnnouncementItem>> ListVisibleAsync(string branchId, string role, AnnouncementCursor? after, int take, CancellationToken cancellationToken);

    Task InsertAsync(NewAnnouncement announcement, CancellationToken cancellationToken);
}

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
