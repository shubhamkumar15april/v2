using System.Text.RegularExpressions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Double-submit CSRF protection, byte-compatible with identity/session.ts:
/// cookie <c>forge_csrf</c> holds a 43-char random token; clients send
/// <c>X-CSRF-TOKEN = base64url(HMAC-SHA256(app secret, "csrf:" + token))</c>. Writes must also be same-origin.
/// </summary>
public sealed partial class CsrfProtector(AppSecret secret, ForgeCookies cookies, IOptions<ForgeOptions> options)
{
    public const string HeaderName = "X-CSRF-TOKEN";

    /// <summary>Validates a state-changing request; returns the supplied token, or null for safe methods.</summary>
    public string? Validate(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method) || HttpMethods.IsOptions(request.Method))
        {
            return null;
        }

        var origin = request.Headers.Origin.ToString();
        var host = request.Headers.Host.ToString();
        var fetchSite = request.Headers["Sec-Fetch-Site"].ToString();
        var supplied = request.Headers[HeaderName].ToString();

        var allowed = new HashSet<string>(StringComparer.Ordinal) { RequestOrigin(request) };
        foreach (var candidate in options.Value.Http.AllowedOrigins)
        {
            if (Uri.TryCreate(candidate.Trim(), UriKind.Absolute, out var uri))
            {
                allowed.Add(uri.GetLeftPart(UriPartial.Authority));
            }
        }

        if (options.Value.Http.TrustProxy && host.Length > 0 && HostPattern().IsMatch(host))
        {
            allowed.Add($"https://{host}");
            var hostname = host.Split(':')[0];
            if (hostname is "localhost" or "127.0.0.1")
            {
                allowed.Add($"http://{host}");
            }
        }

        var sameOrigin = origin.Length == 0 || allowed.Contains(origin);
        var current = request.Cookies[ForgeCookies.Csrf];
        if (fetchSite == "cross-site" || !sameOrigin || current is null || !TokenPattern().IsMatch(current)
            || !AppSecret.SafeEquals(supplied, secret.Sign($"csrf:{current}")))
        {
            throw new ForgeProblemException(403, ProblemCodes.CsrfValidationFailed, "The security token is missing or invalid. Refresh and retry.");
        }

        return supplied;
    }

    /// <summary>
    /// Ensures a CSRF cookie exists (rotating when asked) and returns the matching header token
    /// (<c>refreshCsrf()</c>).
    /// </summary>
    public string Issue(HttpContext context, bool rotate = false)
    {
        ArgumentNullException.ThrowIfNull(context);
        var current = context.Request.Cookies[ForgeCookies.Csrf];
        var raw = !rotate && current is not null && TokenPattern().IsMatch(current) ? current : AppSecret.NewToken();
        if (raw != current)
        {
            cookies.Write(context, ForgeCookies.Csrf, raw);
        }

        return secret.Sign($"csrf:{raw}");
    }

    /// <summary><c>request.nextUrl.origin</c>: scheme and authority of the request as seen by the app.</summary>
    private static string RequestOrigin(HttpRequest request) => $"{request.Scheme}://{request.Host.Value}";

    /// <summary>JavaScript <c>/^[\w-]{43}$/</c>.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{43}$", RegexOptions.CultureInvariant)]
    internal static partial Regex TokenPattern();

    [GeneratedRegex("^[a-zA-Z0-9.-]+(?::\\d{1,5})?$", RegexOptions.CultureInvariant)]
    private static partial Regex HostPattern();
}
