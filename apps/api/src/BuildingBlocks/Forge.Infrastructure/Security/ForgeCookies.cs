using Forge.Infrastructure.Options;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Cookie names and writer. Port of <c>context.cookie()</c> in api/context.ts: HttpOnly, SameSite=Lax, Path=/,
/// Secure on HTTPS, on a trusted <c>X-Forwarded-Proto: https</c>, or in production for non-localhost hosts.
/// </summary>
public sealed class ForgeCookies(IOptions<ForgeOptions> options, IHostEnvironment environment)
{
    public const string Session = "forge_session";
    public const string Csrf = "forge_csrf";
    public const string AccessToken = "forge_access";

    /// <summary>
    /// Lifetime of the Supabase session cookies. <c>@supabase/ssr</c> defaults to 400 days; they hold a refresh token,
    /// so they may not outlive the Forge session (<c>authCookieMaxAge</c> in platform/supabase-auth.ts).
    /// </summary>
    public TimeSpan AuthCookieMaxAge => TimeSpan.FromHours(options.Value.Session.AbsoluteHours);

    /// <summary>Appends a cookie; <paramref name="maxAge"/> of zero deletes it, null makes it a session cookie.</summary>
    public void Write(HttpContext context, string name, string value, TimeSpan? maxAge = null)
    {
        ArgumentNullException.ThrowIfNull(context);
        var request = context.Request;
        var forwardedProto = options.Value.Http.TrustProxy
            ? request.Headers["X-Forwarded-Proto"].ToString().Split(',')[0].Trim().ToLowerInvariant()
            : null;
        var host = request.Host.Host;
        var isLocalHost = host is "127.0.0.1" or "localhost";
        var secure = request.IsHttps
            || forwardedProto == "https"
            || (environment.IsProduction() && !isLocalHost);

        context.Response.Cookies.Append(name, value, new CookieOptions
        {
            Path = "/",
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Secure = secure,
            MaxAge = maxAge,
            IsEssential = true,
        });
    }

    public void Delete(HttpContext context, string name) => Write(context, name, string.Empty, TimeSpan.Zero);
}
