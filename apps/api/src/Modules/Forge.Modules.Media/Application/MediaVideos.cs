using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Media.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Media.Application;

/// <summary>
/// Exercise videos and on-demand classes on Bunny Stream. Uploads go from the browser straight to Bunny with a
/// short-lived TUS signature; playback uses signed, expiring embed URLs issued only to allowed users:
/// staff see every video of the branch; members see ready videos shared with members, and on-demand classes only
/// while they hold an active membership.
/// </summary>
public sealed class MediaVideos(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IBunnyStreamApi bunny,
    IMediaStore store,
    IClock clock)
{
    public static readonly string[] Kinds = ["exercise", "class"];

    public static readonly string[] Visibilities = ["staff", "members"];

    /// <summary>Who may upload and refresh: owners, managers and trainers.</summary>
    public static readonly string[] Authors = [Roles.Owner, Roles.Manager, Roles.Trainer];

    private static readonly Duration UploadLifetime = Duration.FromHours(2);

    private static readonly Duration PlaybackLifetime = Duration.FromHours(1);

    public async Task<MediaVideoList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("kind", "limit");
        var session = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var kind = query.Get("kind") is { } rawKind ? Input.Choice(JsonSerializer.SerializeToElement(rawKind), "kind", Kinds) : null;
        var limit = Input.Limit(query.Get("limit"), 50, 100);
        var rows = await store.VideosAsync(branch.Id, kind, session.Role == Roles.Member, limit, cancellationToken).ConfigureAwait(false);
        return new MediaVideoList([.. rows.Select(Project)]);
    }

    public async Task<MediaUploadCreated> CreateAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        // Each upload creates a billable Bunny video: bound how fast one account can create them.
        await throttle.HitAsync("media-upload", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var title = Input.RequiredString(Input.Get(input, "title"), "title", 160);
        var kind = Input.Choice(Input.Get(input, "kind"), "kind", Kinds);
        var visibilityValue = Input.Get(input, "visibility");
        var visibility = Input.IsNullish(visibilityValue) ? "staff" : Input.Choice(visibilityValue, "visibility", Visibilities);

        var library = await RequireLibraryAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var apiKey = connectivity.UnprotectSecret(library.ApiKeyCiphertext, MediaLibrarySettings.ApiKeyAad(branch.Id));
        var collectionId = library.CollectionId;
        if (collectionId is null)
        {
            collectionId = await CallBunnyAsync(() => bunny.CreateCollectionAsync(library.LibraryId, apiKey, $"Forge {branch.Name}", cancellationToken)).ConfigureAwait(false);
            await store.SetCollectionAsync(branch.Id, collectionId, cancellationToken).ConfigureAwait(false);
        }

        var bunnyVideoId = await CallBunnyAsync(() => bunny.CreateVideoAsync(library.LibraryId, apiKey, title, collectionId, cancellationToken)).ConfigureAwait(false);
        var id = ForgeId.New("vid");
        var row = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var inserted = await store.InsertVideoAsync(id, branch.Id, bunnyVideoId, title, kind, visibility, actor.UserId, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "media.video_created",
                    "media_video",
                    id,
                    new Dictionary<string, object?> { ["kind"] = kind, ["visibility"] = visibility, ["bunnyVideoId"] = bunnyVideoId },
                    cancellationToken: ct).ConfigureAwait(false);
                return inserted;
            },
            cancellationToken).ConfigureAwait(false);

        var expires = (clock.GetCurrentInstant() + UploadLifetime).ToUnixTimeSeconds();
        return new MediaUploadCreated(
            Project(row),
            new MediaUploadTicket(
                BunnySigning.TusEndpoint, library.LibraryId, bunnyVideoId, expires,
                BunnySigning.TusSignature(library.LibraryId, apiKey, expires, bunnyVideoId)));
    }

    public async Task<MediaPlayback> PlaybackAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var video = await store.VideoAsync(branch.Id, id, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing("Video not found.");
        if (session.Role == Roles.Member)
        {
            if (video.Visibility != "members" || video.Status != MediaStatus.Ready)
            {
                throw Problem.Missing("Video not found.");
            }

            var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
            if (video.Kind == "class"
                && (string.IsNullOrEmpty(session.MemberId)
                    || !await store.HasActiveMembershipAsync(branch.Id, session.MemberId, today, cancellationToken).ConfigureAwait(false)))
            {
                throw Problem.Forbidden("An active membership is required for on-demand classes.");
            }
        }

        if (video.Status != MediaStatus.Ready)
        {
            throw Problem.Conflict("This video is still processing.", "media-not-ready");
        }

        var library = await RequireLibraryAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var tokenKey = connectivity.UnprotectSecret(library.TokenKeyCiphertext, MediaLibrarySettings.TokenKeyAad(branch.Id));
        var expiresAt = clock.GetCurrentInstant() + PlaybackLifetime;
        var expires = expiresAt.ToUnixTimeSeconds();
        return new MediaPlayback(video.Id, BunnySigning.EmbedUrl(library.LibraryId, video.BunnyVideoId, tokenKey, expires), JsTimestamp.Format(Instant.FromUnixTimeSeconds(expires)));
    }

    /// <summary>Re-reads the status from Bunny (for installs whose webhook cannot reach Forge).</summary>
    public async Task<MediaVideoItem> RefreshAsync(string id, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        await throttle.HitAsync("media-refresh", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var video = await store.VideoAsync(branch.Id, id, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing("Video not found.");
        var library = await RequireLibraryAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        return Project(await SyncAsync(library, video, connectivity, bunny, store, cancellationToken).ConfigureAwait(false));
    }

    public async Task DeleteAsync(string id, CancellationToken cancellationToken)
    {
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var video = await store.VideoAsync(branch.Id, id, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing("Video not found.");
        var library = await store.LibraryAsync(branch.Id, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw MediaNotConfigured();
        var apiKey = connectivity.UnprotectSecret(library.ApiKeyCiphertext, MediaLibrarySettings.ApiKeyAad(branch.Id));
        await CallBunnyAsync(async () =>
        {
            await bunny.DeleteVideoAsync(library.LibraryId, apiKey, video.BunnyVideoId, cancellationToken).ConfigureAwait(false);
            return true;
        }).ConfigureAwait(false);
        await unitOfWork.InTransactionAsync(
            async ct =>
            {
                await store.DeleteVideoAsync(branch.Id, video.Id, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "media.video_deleted",
                    "media_video",
                    video.Id,
                    new Dictionary<string, object?> { ["kind"] = video.Kind, ["title"] = video.Title },
                    cancellationToken: ct).ConfigureAwait(false);
                return true;
            },
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Fetches the video from Bunny and stores its status, duration and thumbnail.</summary>
    internal static async Task<MediaVideoRow> SyncAsync(
        MediaLibraryRow library, MediaVideoRow video, IProviderConnectivity connectivity, IBunnyStreamApi bunny, IMediaStore store, CancellationToken cancellationToken)
    {
        var apiKey = connectivity.UnprotectSecret(library.ApiKeyCiphertext, MediaLibrarySettings.ApiKeyAad(library.BranchId));
        var remote = await CallBunnyAsync(() => bunny.GetVideoAsync(library.LibraryId, apiKey, video.BunnyVideoId, cancellationToken)).ConfigureAwait(false);
        var status = remote is null ? MediaStatus.Failed : MediaStatus.FromBunny(remote.Status);
        var thumbnail = remote?.ThumbnailFileName is { Length: > 0 } file && library.CdnHostname is { } cdn
            ? $"https://{cdn}/{Uri.EscapeDataString(video.BunnyVideoId)}/{Uri.EscapeDataString(file)}"
            : video.ThumbnailUrl;
        var duration = remote?.LengthSeconds is > 0 ? remote.LengthSeconds : video.DurationSeconds;
        return await store.UpdateVideoStatusAsync(video.Id, status, duration, thumbnail, cancellationToken).ConfigureAwait(false) ?? video;
    }

    internal static MediaVideoItem Project(MediaVideoRow row) =>
        new(row.Id, row.Title, row.Kind, row.Visibility, row.Status, row.DurationSeconds, row.ThumbnailUrl, JsTimestamp.Format(row.CreatedAt), JsTimestamp.Format(row.UpdatedAt));

    private async Task<MediaLibraryRow> RequireLibraryAsync(string branchId, CancellationToken cancellationToken) =>
        await store.LibraryAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false) is { Enabled: true } library
            ? library
            : throw MediaNotConfigured();

    private static ForgeProblemException MediaNotConfigured() =>
        new(409, "media-not-configured", "Configure and enable the Bunny Stream library in Settings -> Integrations first.");

    private static async Task<T> CallBunnyAsync<T>(Func<Task<T>> call)
    {
        try
        {
            return await call().ConfigureAwait(false);
        }
        catch (BunnyStreamException)
        {
            throw new ForgeProblemException(502, "media-unavailable", "Bunny Stream did not respond. Try again shortly.");
        }
    }
}
