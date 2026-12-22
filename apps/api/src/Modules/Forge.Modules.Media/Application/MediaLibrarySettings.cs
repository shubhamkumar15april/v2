using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Media.Application;

/// <summary>
/// GET/PUT /media/library: the branch's Bunny Stream library. The library API key and the embed token key are
/// encrypted at rest (same envelope as provider connector secrets) and only their masks are returned. The webhook
/// URL carries a random token; only its SHA-256 is stored, so the full URL is shown once, when issued.
/// </summary>
public sealed partial class MediaLibrarySettings(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IMediaStore store)
{
    public static string ApiKeyAad(string branchId) => $"media:{branchId}:api-key";

    public static string TokenKeyAad(string branchId) => $"media:{branchId}:token-key";

    public static string HashWebhookToken(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public async Task<MediaLibraryItem> GetAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var row = await store.LibraryAsync(branch.Id, forUpdate: false, cancellationToken).ConfigureAwait(false);
        return Project(row, row is not null && await store.HasWebhookTokenAsync(branch.Id, cancellationToken).ConfigureAwait(false));
    }

    public async Task<MediaLibrarySaved> SaveAsync(JsonElement input, string publicOrigin, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("media-library-write", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var libraryId = Input.RequiredString(Input.Get(input, "libraryId"), "libraryId", 32);
        if (!LibraryIdPattern().IsMatch(libraryId))
        {
            throw Problem.Invalid("libraryId must be the numeric Bunny Stream library ID.");
        }

        var cdnHostname = Input.Optional(Input.Get(input, "cdnHostname"), "cdnHostname", 253)?.ToLowerInvariant();
        // Thumbnails render as <img src> on every member's screen: only Bunny CDN hosts (the CSP allows nothing else).
        if (cdnHostname is not null && (!HostnamePattern().IsMatch(cdnHostname) || !cdnHostname.EndsWith(".b-cdn.net", StringComparison.Ordinal)))
        {
            throw Problem.Invalid("cdnHostname must be the Bunny CDN host name, such as vz-abc123.b-cdn.net.");
        }

        var rawApiKey = Input.Optional(Input.Get(input, "apiKey"), "apiKey", 200);
        var rawTokenKey = Input.Optional(Input.Get(input, "tokenKey"), "tokenKey", 200);
        var apiKey = rawApiKey is null ? null : connectivity.AssertStrongSecret(rawApiKey, 24, "Bunny Stream API key");
        var tokenKey = rawTokenKey is null ? null : connectivity.AssertStrongSecret(rawTokenKey, 24, "Bunny Stream token authentication key");
        var enabled = Input.Get(input, "enabled") is { ValueKind: JsonValueKind.True };
        var rotateWebhook = Input.Get(input, "rotateWebhook") is { ValueKind: JsonValueKind.True };

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.LibraryAsync(branch.Id, forUpdate: true, ct).ConfigureAwait(false);
                if (existing is null && (apiKey is null || tokenKey is null))
                {
                    throw Problem.Invalid("The Bunny Stream API key and token authentication key are required for a new library.");
                }

                var issueWebhook = existing is null || rotateWebhook || !await store.HasWebhookTokenAsync(branch.Id, ct).ConfigureAwait(false);
                var webhookToken = issueWebhook ? Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32)) : null;
                var libraryChanged = existing is not null && existing.LibraryId != libraryId;
                var saved = await store.UpsertLibraryAsync(
                    new MediaLibraryWrite(
                        branch.Id,
                        libraryId,
                        cdnHostname,
                        apiKey is null ? existing!.ApiKeyCiphertext : connectivity.ProtectSecret(apiKey, ApiKeyAad(branch.Id)),
                        apiKey is null ? existing!.ApiKeyMask : connectivity.MaskSecret(apiKey),
                        tokenKey is null ? existing!.TokenKeyCiphertext : connectivity.ProtectSecret(tokenKey, TokenKeyAad(branch.Id)),
                        tokenKey is null ? existing!.TokenKeyMask : connectivity.MaskSecret(tokenKey),
                        libraryChanged ? null : existing?.CollectionId,
                        webhookToken is null ? null : HashWebhookToken(webhookToken),
                        enabled,
                        (existing?.Version ?? 0) + 1,
                        actor.UserId),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "media.library_updated",
                    "branch",
                    branch.Id,
                    new Dictionary<string, object?>
                    {
                        ["libraryId"] = libraryId,
                        ["enabled"] = enabled,
                        ["apiKeyRotated"] = apiKey is not null,
                        ["tokenKeyRotated"] = tokenKey is not null,
                        ["webhookIssued"] = webhookToken is not null,
                    },
                    cancellationToken: ct).ConfigureAwait(false);
                var webhookUrl = webhookToken is null ? null : $"{publicOrigin.TrimEnd('/')}/api/v1/webhooks/media/{webhookToken}";
                return new MediaLibrarySaved(Project(saved, webhookConfigured: true), webhookUrl);
            },
            cancellationToken).ConfigureAwait(false);
    }

    private static MediaLibraryItem Project(MediaLibraryRow? row, bool webhookConfigured) =>
        row is null
            ? new MediaLibraryItem(false, null, null, null, null, false, false, 0, null)
            : new MediaLibraryItem(
                true, row.LibraryId, row.CdnHostname, row.ApiKeyMask, row.TokenKeyMask, row.Enabled, webhookConfigured, row.Version,
                JsTimestamp.Format(row.UpdatedAt));

    [GeneratedRegex("^[0-9]{1,20}$")]
    private static partial Regex LibraryIdPattern();

    [GeneratedRegex("^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")]
    private static partial Regex HostnamePattern();
}
