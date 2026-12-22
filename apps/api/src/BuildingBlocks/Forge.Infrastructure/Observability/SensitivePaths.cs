using Microsoft.AspNetCore.Http;

namespace Forge.Infrastructure.Observability;

/// <summary>
/// Request paths that carry a bearer secret in their last segment (a privacy export download token, the media
/// webhook token). Logs and traces record the redacted form, so the secret never reaches Grafana or log files.
/// </summary>
public static class SensitivePaths
{
    public const string Placeholder = "[redacted]";

    private static readonly string[] SecretPrefixes =
    [
        "/api/v1/privacy-exports/",
        "/api/v1/webhooks/media/",
    ];

    /// <summary>The path with a secret segment replaced by <see cref="Placeholder"/>; other paths unchanged.</summary>
    public static string Redact(string? path)
    {
        if (string.IsNullOrEmpty(path))
        {
            return path ?? string.Empty;
        }

        foreach (var prefix in SecretPrefixes)
        {
            if (path.Length > prefix.Length && path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return prefix + Placeholder;
            }
        }

        return path;
    }

    public static string Redact(PathString path) => Redact(path.Value);
}
