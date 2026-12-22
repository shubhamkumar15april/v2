using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Forge.Modules.Media.Domain;

/// <summary>
/// Bunny Stream's documented signing formulas (pure functions; no HTTP).
/// <list type="bullet">
/// <item>TUS upload: <c>AuthorizationSignature = sha256_hex(libraryId + apiKey + expires + videoId)</c>.</item>
/// <item>Embed token authentication: <c>token = sha256_hex(tokenKey + videoId + expires)</c>, sent as
/// <c>?token=…&amp;expires=…</c> on <c>iframe.mediadelivery.net/embed/{libraryId}/{videoId}</c>.</item>
/// </list>
/// </summary>
public static class BunnySigning
{
    public const string TusEndpoint = "https://video.bunnycdn.com/tusupload";

    public const string EmbedHost = "https://iframe.mediadelivery.net";

    public static string TusSignature(string libraryId, string apiKey, long expiresUnixSeconds, string videoId) =>
        Sha256Hex(libraryId + apiKey + expiresUnixSeconds.ToString(CultureInfo.InvariantCulture) + videoId);

    public static string EmbedToken(string tokenKey, string videoId, long expiresUnixSeconds) =>
        Sha256Hex(tokenKey + videoId + expiresUnixSeconds.ToString(CultureInfo.InvariantCulture));

    public static string EmbedUrl(string libraryId, string videoId, string tokenKey, long expiresUnixSeconds) =>
        string.Create(
            CultureInfo.InvariantCulture,
            $"{EmbedHost}/embed/{Uri.EscapeDataString(libraryId)}/{Uri.EscapeDataString(videoId)}?token={EmbedToken(tokenKey, videoId, expiresUnixSeconds)}&expires={expiresUnixSeconds}");

    private static string Sha256Hex(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}

/// <summary>Bunny's numeric video status mapped to Forge's four states.</summary>
public static class MediaStatus
{
    public const string Created = "created";
    public const string Processing = "processing";
    public const string Ready = "ready";
    public const string Failed = "failed";

    /// <summary>0 created, 1 uploaded, 2 processing, 3 transcoding, 4 finished, 5 error, 6 upload failed; anything newer counts as processing.</summary>
    public static string FromBunny(int status) => status switch
    {
        0 => Created,
        4 => Ready,
        5 or 6 => Failed,
        _ => Processing,
    };
}
