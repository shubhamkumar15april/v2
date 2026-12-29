using System.Security.Claims;
using System.Text.Encodings.Web;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Security.Tokens;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identity;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security;

/// <summary>
/// The <c>Forge</c> authentication scheme.
/// 1. A valid <c>forge_access</c> JWT (when enabled) is honoured; its session row is re-checked at most every
///    <c>SessionRecheckSeconds</c>.
/// 2. Otherwise the <c>forge_session</c> cookie is validated against the database (and Supabase while coexisting),
///    and a fresh <c>forge_access</c> JWT is issued when enabled.
/// The authenticated <see cref="AuthenticatedSession"/> is stored in <c>HttpContext.Items</c> for <see cref="HttpCurrentSession"/>.
/// </summary>
public sealed class ForgeAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    SessionAuthenticator authenticator,
    AccessTokenService accessTokens,
    ForgeCookies cookies,
    IMemoryCache cache,
    IOptions<Options.ForgeOptions> forgeOptions,
    PermissionMode mode,
    IDataScope scope) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Forge";
    public const string SessionItemKey = "forge.session";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // This may run before the endpoint pipeline, which gives the request its own scope afterwards.
        await scope.LimitToAsync(DataScope.SignIn, Context.RequestAborted).ConfigureAwait(false);
        if (accessTokens.Enabled && Request.Cookies[ForgeCookies.AccessToken] is { Length: > 0 } jwt)
        {
            var sessionId = await accessTokens.ValidateAsync(jwt).ConfigureAwait(false);
            if (sessionId is not null)
            {
                // A changed assignment counts from the next request on, so nothing that depends on one is remembered.
                var cached = mode.UsesAssignments
                    ? await authenticator.LoadByIdAsync(sessionId, Context.RequestAborted).ConfigureAwait(false)
                    : await cache.GetOrCreateAsync(
                    CacheKey(sessionId),
                    entry =>
                    {
                        entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(Math.Max(1, forgeOptions.Value.AccessTokens.SessionRecheckSeconds));
                        return authenticator.LoadByIdAsync(sessionId, Context.RequestAborted);
                    }).ConfigureAwait(false);
                if (cached is not null)
                {
                    return Success(cached);
                }

                cache.Remove(CacheKey(sessionId));
            }

            cookies.Delete(Context, ForgeCookies.AccessToken);
        }

        if (!SessionAuthenticator.HasValidShape(Request.Cookies[ForgeCookies.Session]))
        {
            return AuthenticateResult.NoResult();
        }

        var session = await authenticator.AuthenticateAsync(Context, Context.RequestAborted).ConfigureAwait(false);
        if (session is null)
        {
            return AuthenticateResult.NoResult();
        }

        if (accessTokens.Enabled)
        {
            cookies.Write(Context, ForgeCookies.AccessToken, accessTokens.Issue(session), accessTokens.Lifetime);
        }

        return Success(session);
    }

    private AuthenticateResult Success(AuthenticatedSession session)
    {
        Context.Items[SessionItemKey] = session;
        return AuthenticateResult.Success(new AuthenticationTicket(PrincipalOf(session), SchemeName));
    }

    /// <summary>The claims the role policies read.</summary>
    public static ClaimsPrincipal PrincipalOf(AuthenticatedSession session)
    {
        ArgumentNullException.ThrowIfNull(session);
        return new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, session.UserId),
                new Claim(ClaimTypes.Role, session.Role),
                new Claim(AccessTokenService.SessionIdClaim, session.Id),
                new Claim(AccessTokenService.BranchClaim, session.BranchId),
                new Claim(AccessTokenService.MustChangePasswordClaim, session.MustChangePassword ? "true" : "false"),
            ],
            SchemeName));
    }

    internal static string CacheKey(string sessionId) => $"forge:session:{sessionId}";
}
