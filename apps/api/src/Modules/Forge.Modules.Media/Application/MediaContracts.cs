using NodaTime;

namespace Forge.Modules.Media.Application;

/// <summary>GET/PUT /media/library: the branch's Bunny Stream library (keys masked; never returned).</summary>
public sealed record MediaLibraryItem(
    bool Configured,
    string? LibraryId,
    string? CdnHostname,
    string? ApiKeyMask,
    string? TokenKeyMask,
    bool Enabled,
    bool WebhookConfigured,
    int Version,
    string? UpdatedAt);

/// <summary>PUT /media/library: <see cref="WebhookUrl"/> is returned only when a new webhook token was issued.</summary>
public sealed record MediaLibrarySaved(MediaLibraryItem Library, string? WebhookUrl);

public sealed record MediaVideoItem(
    string Id,
    string Title,
    string Kind,
    string Visibility,
    string Status,
    int? DurationSeconds,
    string? ThumbnailUrl,
    string CreatedAt,
    string UpdatedAt);

public sealed record MediaVideoList(IReadOnlyList<MediaVideoItem> Items);

/// <summary>The TUS headers the browser sends straight to Bunny (the file never passes through Forge).</summary>
public sealed record MediaUploadTicket(string Endpoint, string LibraryId, string VideoId, long Expires, string Signature);

public sealed record MediaUploadCreated(MediaVideoItem Video, MediaUploadTicket Upload);

public sealed record MediaPlayback(string VideoId, string EmbedUrl, string ExpiresAt);

public sealed record MediaWebhookReceived(bool Received);

public sealed record MediaLibraryRow(
    string BranchId,
    string LibraryId,
    string? CdnHostname,
    string ApiKeyCiphertext,
    string ApiKeyMask,
    string TokenKeyCiphertext,
    string TokenKeyMask,
    string? CollectionId,
    bool Enabled,
    int Version,
    Instant UpdatedAt);

public sealed record MediaLibraryWrite(
    string BranchId,
    string LibraryId,
    string? CdnHostname,
    string ApiKeyCiphertext,
    string ApiKeyMask,
    string TokenKeyCiphertext,
    string TokenKeyMask,
    string? CollectionId,
    string? WebhookTokenHash,
    bool Enabled,
    int Version,
    string UpdatedBy);

public sealed record MediaVideoRow(
    string Id,
    string BranchId,
    string BunnyVideoId,
    string Title,
    string Kind,
    string Visibility,
    string Status,
    int? DurationSeconds,
    string? ThumbnailUrl,
    Instant CreatedAt,
    Instant UpdatedAt);

/// <summary>What Bunny reports for one video (<c>GET /library/{id}/videos/{guid}</c>).</summary>
public sealed record BunnyVideo(string VideoId, int Status, int? LengthSeconds, string? ThumbnailFileName);

/// <summary>Bunny Stream management API (<c>video.bunnycdn.com</c>, <c>AccessKey</c> header).</summary>
public interface IBunnyStreamApi
{
    Task<string> CreateCollectionAsync(string libraryId, string apiKey, string name, CancellationToken cancellationToken);

    Task<string> CreateVideoAsync(string libraryId, string apiKey, string title, string? collectionId, CancellationToken cancellationToken);

    /// <summary>Null when Bunny has no such video.</summary>
    Task<BunnyVideo?> GetVideoAsync(string libraryId, string apiKey, string videoId, CancellationToken cancellationToken);

    /// <summary>Deletes the video; a video already gone counts as deleted.</summary>
    Task DeleteVideoAsync(string libraryId, string apiKey, string videoId, CancellationToken cancellationToken);
}

/// <summary>Bunny was unreachable or refused the call; answered as 502 <c>media-unavailable</c>.</summary>
public sealed class BunnyStreamException : Exception
{
    public BunnyStreamException()
    {
    }

    public BunnyStreamException(string message)
        : base(message)
    {
    }

    public BunnyStreamException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

public interface IMediaStore
{
    Task<MediaLibraryRow?> LibraryAsync(string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task<bool> HasWebhookTokenAsync(string branchId, CancellationToken cancellationToken);

    Task<MediaLibraryRow?> LibraryByWebhookAsync(string webhookTokenHash, CancellationToken cancellationToken);

    Task<MediaLibraryRow> UpsertLibraryAsync(MediaLibraryWrite write, CancellationToken cancellationToken);

    Task SetCollectionAsync(string branchId, string collectionId, CancellationToken cancellationToken);

    Task<IReadOnlyList<MediaVideoRow>> VideosAsync(string branchId, string? kind, bool membersOnly, int limit, CancellationToken cancellationToken);

    Task<MediaVideoRow?> VideoAsync(string branchId, string id, CancellationToken cancellationToken);

    Task<MediaVideoRow?> VideoByBunnyIdAsync(string branchId, string bunnyVideoId, CancellationToken cancellationToken);

    Task<MediaVideoRow> InsertVideoAsync(string id, string branchId, string bunnyVideoId, string title, string kind, string visibility, string createdBy, CancellationToken cancellationToken);

    Task<MediaVideoRow?> UpdateVideoStatusAsync(string id, string status, int? durationSeconds, string? thumbnailUrl, CancellationToken cancellationToken);

    Task DeleteVideoAsync(string branchId, string id, CancellationToken cancellationToken);

    /// <summary>True when the member has a membership whose status is active and that covers <paramref name="day"/>.</summary>
    Task<bool> HasActiveMembershipAsync(string branchId, string memberId, string day, CancellationToken cancellationToken);
}
