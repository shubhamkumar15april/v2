using Forge.Api.Problems;
using Forge.Modularity;
using Forge.SharedKernel.Problems;

namespace Forge.Api.Pipeline;

/// <summary>
/// First checks of <c>dispatch()</c>, applied to every <c>/api/v1</c> request before routing:
/// method-override headers → 400 <c>method-override-forbidden</c>; undecodable segments or NUL bytes → 400 <c>invalid-path</c>.
/// </summary>
public sealed class RequestGuardMiddleware(RequestDelegate next)
{
    private static readonly string[] OverrideHeaders = ["X-HTTP-Method-Override", "X-Method-Override", "X-HTTP-Method"];

    /// <summary>The only methods the API serves; TRACE/TRACK (cross-site tracing), CONNECT, OPTIONS and WebDAV verbs are refused before routing, so they never reach the legacy proxy either.</summary>
    private static readonly HashSet<string> AllowedMethods = new(StringComparer.OrdinalIgnoreCase) { "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE" };

    public const string AllowHeader = "GET, HEAD, POST, PUT, PATCH, DELETE";

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (!ApiPaths.IsApi(context.Request.Path))
        {
            await next(context).ConfigureAwait(false);
            return;
        }

        if (!AllowedMethods.Contains(context.Request.Method))
        {
            await ProblemResponses.WriteAsync(
                context,
                new ForgeProblemException(405, ProblemCodes.MethodNotAllowed, "HTTP method is not allowed.", new Dictionary<string, string> { ["Allow"] = AllowHeader })).ConfigureAwait(false);
            return;
        }

        if (OverrideHeaders.Any(context.Request.Headers.ContainsKey))
        {
            await ProblemResponses.WriteAsync(context, new ForgeProblemException(400, ProblemCodes.MethodOverrideForbidden, "HTTP method override headers are not permitted.")).ConfigureAwait(false);
            return;
        }

        if (!IsValidRawPath(context))
        {
            await ProblemResponses.WriteAsync(context, new ForgeProblemException(400, ProblemCodes.InvalidPath, "Invalid request path.")).ConfigureAwait(false);
            return;
        }

        await next(context).ConfigureAwait(false);
    }

    /// <summary>Mirrors <c>path.split("/").map(decodeURIComponent)</c> plus the NUL check.</summary>
    private static bool IsValidRawPath(HttpContext context)
    {
        var rawTarget = context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpRequestFeature>()?.RawTarget;
        var raw = string.IsNullOrEmpty(rawTarget) ? context.Request.Path.Value ?? string.Empty : rawTarget;
        var query = raw.IndexOf('?', StringComparison.Ordinal);
        var path = query >= 0 ? raw[..query] : raw;
        foreach (var segment in path.Split('/'))
        {
            if (!TryDecodeUriComponent(segment, out var decoded) || decoded.Contains('\0', StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>Strict percent-decoding that, like JavaScript, rejects malformed escapes and invalid UTF-8.</summary>
    internal static bool TryDecodeUriComponent(string value, out string decoded)
    {
        decoded = value;
        if (!value.Contains('%', StringComparison.Ordinal))
        {
            return true;
        }

        var bytes = new List<byte>(value.Length);
        for (var i = 0; i < value.Length; i++)
        {
            if (value[i] != '%')
            {
                bytes.AddRange(System.Text.Encoding.UTF8.GetBytes(value[i].ToString()));
                continue;
            }

            if (i + 2 >= value.Length || !Uri.IsHexDigit(value[i + 1]) || !Uri.IsHexDigit(value[i + 2]))
            {
                return false;
            }

            bytes.Add(Convert.ToByte(value.Substring(i + 1, 2), 16));
            i += 2;
        }

        try
        {
            decoded = new System.Text.UTF8Encoding(false, throwOnInvalidBytes: true).GetString([.. bytes]);
            return true;
        }
        catch (System.Text.DecoderFallbackException)
        {
            return false;
        }
    }
}
