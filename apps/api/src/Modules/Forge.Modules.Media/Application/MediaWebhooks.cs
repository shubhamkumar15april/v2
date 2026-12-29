using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Media.Application;

/// <summary>
/// POST /webhooks/media/{token}: Bunny's video status callback. The token in the path picks the branch library
/// (only its SHA-256 is stored). The payload is never trusted: only <c>VideoGuid</c> is read, and the status,
/// duration and thumbnail are re-fetched from Bunny's API before anything is stored.
/// </summary>
public sealed class MediaWebhooks(
    IRequestThrottle throttle,
    IProviderConnectivity connectivity,
    IBunnyStreamApi bunny,
    IMediaStore store,
    IDataScope scope)
{
    public async Task<MediaWebhookReceived> ReceiveAsync(string token, Func<CancellationToken, Task<string>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var hash = MediaLibrarySettings.HashWebhookToken(token ?? string.Empty);
        var library = await store.LibraryByWebhookAsync(hash, cancellationToken).ConfigureAwait(false);
        if (library is null)
        {
            // Unknown tokens are probes: limit them per client address before answering 404.
            await throttle.HitAsync("media-webhook-miss", string.Empty, 10, ThrottleScope.Ip, cancellationToken).ConfigureAwait(false);
            throw Problem.Missing("Webhook not found.");
        }

        await scope.LimitToAsync(DataScope.ForBranch(library.BranchId), cancellationToken).ConfigureAwait(false);

        // Each accepted callback costs one Bunny API read; bound it per library.
        await throttle.HitAsync("media-webhook", library.BranchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);

        string? videoGuid;
        try
        {
            using var document = JsonDocument.Parse(await readBody(cancellationToken).ConfigureAwait(false));
            videoGuid = document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty("VideoGuid", out var guid) && guid.ValueKind == JsonValueKind.String
                    ? guid.GetString()
                    : null;
        }
        catch (JsonException)
        {
            throw Problem.Invalid("Webhook body must be JSON.");
        }

        if (string.IsNullOrWhiteSpace(videoGuid) || videoGuid.Length > 64)
        {
            throw Problem.Invalid("VideoGuid is required.");
        }

        var video = await store.VideoByBunnyIdAsync(library.BranchId, videoGuid, cancellationToken).ConfigureAwait(false);
        if (video is not null && library.Enabled)
        {
            await MediaVideos.SyncAsync(library, video, connectivity, bunny, store, cancellationToken).ConfigureAwait(false);
        }

        return new MediaWebhookReceived(true);
    }
}
