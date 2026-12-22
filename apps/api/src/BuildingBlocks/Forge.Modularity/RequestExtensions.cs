using Forge.Application.Common;

namespace Forge.Modularity;

/// <summary>Request helpers shared by module endpoints.</summary>
public static class RequestExtensions
{
    /// <summary>The query string as <see cref="QueryValues"/> (first value per key, like <c>URLSearchParams.get</c>).</summary>
    public static QueryValues QueryValues(this HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        return new QueryValues(request.Query.ToDictionary(p => p.Key, p => p.Value.FirstOrDefault(), StringComparer.Ordinal));
    }

    /// <summary>The <c>If-Match</c> header, for <see cref="EntityVersion.Match"/>.</summary>
    public static string? IfMatch(this HttpRequest request) => request?.Headers.IfMatch.FirstOrDefault();

    /// <summary>Sets <c>ETag: "version"</c>.</summary>
    public static void SetVersion(this HttpResponse response, int version)
    {
        ArgumentNullException.ThrowIfNull(response);
        response.Headers.ETag = EntityVersion.Tag(version);
    }
}
