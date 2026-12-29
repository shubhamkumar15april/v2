using Forge.Api.Auth;
using Forge.Api.Problems;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Security;
using Forge.Modularity;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Api.Pipeline;

/// <summary>
/// The per-endpoint part of <c>dispatch()</c>, applied only to endpoints implemented in .NET
/// (requests forwarded to the legacy BFF are left untouched so its own checks run exactly once). Order:
/// path-parameter guard → request limit (<see cref="RatePolicy"/>) → origin/CSRF → session-cookie presence → authentication →
/// the branch's share → password-change gate → branch guard (<see cref="BranchGuard"/>). A request with an API key skips CSRF (no browser sends one by itself)
/// and is refused unless the operation carries <see cref="PublicApi"/>. Role checks follow in the authorization middleware.
/// </summary>
public sealed class ForgeEndpointPipelineMiddleware(
    RequestDelegate next,
    BurstThrottle throttle,
    SessionFailureGuard sessions,
    CsrfProtector csrf,
    ClientAddressResolver addresses,
    IOptions<ForgeOptions> options,
    ForgeExceptionHandler exceptions)
{
    private static readonly HashSet<string> PasswordChangeRoutes = new(StringComparer.Ordinal)
    {
        "/session", "/auth/logout", "/auth/change-password", "/health",
    };

    /// <summary>What somebody who has to set up two-step sign-in first may still use (<c>twoStepSetupRoutes</c> in dispatch.ts).</summary>
    private static readonly HashSet<string> TwoStepSetupRoutes = new(PasswordChangeRoutes, StringComparer.Ordinal)
    {
        "/me/account", "/auth/mfa/setup", "/auth/mfa/verify", "/auth/switch-branch",
    };

    private static readonly Duration Window = Duration.FromMinutes(1);

    /// <summary>Characters rejected in path parameters (dispatch.ts: <c>/[\0\r\n&lt;&gt;'"\\;]/</c>).</summary>
    private static readonly System.Buffers.SearchValues<char> UnsafeParameterChars = System.Buffers.SearchValues.Create("\0\r\n<>'\"\\;");

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var access = context.GetEndpoint()?.Metadata.GetMetadata<ForgeAccess>();
        if (access is null)
        {
            await next(context).ConfigureAwait(false);
            return;
        }

        ProblemResponses.ApplyNoStoreHeaders(context);
        var routePath = RoutePath(context);
        var health = routePath == "/health";
        var webhook = access.IsPublic && routePath.StartsWith("/webhooks/", StringComparison.Ordinal);
        var apiKey = health ? null : ApiKeyAuthenticator.Presented(context.Request);
        var rateClass = RatePolicy.ForRequest(RatePolicy.ClassOf(context.Request.Method, routePath, access), context.Request.Query);
        var problem = Check(context, access, health, webhook, apiKey, rateClass);
        if (problem is not null)
        {
            await ProblemResponses.WriteAsync(context, problem).ConfigureAwait(false);
            return;
        }

        // Errors of .NET-served operations are rendered here, like dispatch()'s catch block, so the BFF's
        // response headers are not replaced by the generic exception-handler middleware.
        try
        {
            await AuthenticateAndRunAsync(context, access, routePath, health, apiKey, rateClass).ConfigureAwait(false);
        }
        catch (Exception ex) when (!context.Response.HasStarted && !context.RequestAborted.IsCancellationRequested)
        {
            await exceptions.TryHandleAsync(context, ex, context.RequestAborted).ConfigureAwait(false);
        }
    }

    /// <summary>The session behind the request's cookies, if any.</summary>
    private async Task<AuthenticatedSession?> AuthenticateSessionAsync(HttpContext context)
    {
        var result = await context.AuthenticateAsync(ForgeAuthenticationHandler.SchemeName).ConfigureAwait(false);
        if (result.Succeeded)
        {
            context.User = result.Principal;
        }

        var session = context.Items[ForgeAuthenticationHandler.SessionItemKey] as AuthenticatedSession;
        if (context.Request.Cookies[ForgeCookies.Session] is { } token && SessionAuthenticator.HasValidShape(token))
        {
            sessions.Record(addresses.Resolve(context), token, valid: session is not null);
        }

        return session;
    }

    /// <summary>The branch an API key acts for. Its cookies, if any, are not looked at.</summary>
    private async Task<AuthenticatedSession> AuthenticateKeyAsync(HttpContext context, string apiKey)
    {
        var address = addresses.Resolve(context);
        try
        {
            var session = await context.RequestServices.GetRequiredService<ApiKeyAuthenticator>()
                .AuthenticateAsync(context, apiKey, context.GetEndpoint()?.Metadata.GetMetadata<PublicApi>()?.Scope, context.RequestAborted)
                .ConfigureAwait(false);
            sessions.Record(address, apiKey, valid: true);
            context.Items[ForgeAuthenticationHandler.SessionItemKey] = session;
            context.User = ForgeAuthenticationHandler.PrincipalOf(session);
            return session;
        }
        catch (ForgeProblemException ex) when (ex.Code == ProblemCodes.InvalidApiKey)
        {
            sessions.Record(address, apiKey, valid: false);
            throw;
        }
    }

    /// <summary>One branch's share of this process. Its reads wait when it is used up; its writes and payments still go through.</summary>
    private void CountForTenant(AuthenticatedSession? session, string rateClass)
    {
        var units = RatePolicy.TenantUnits(rateClass);
        if (session is null || units == 0)
        {
            return;
        }

        var share = throttle.Hit($"api:tenant:{session.BranchId}", options.Value.RateLimits.Tenant, Window, units);
        if (!share.Allowed && RatePolicy.YieldsToTenant(rateClass))
        {
            throw TooManyRequests(share);
        }
    }

    private static ForgeProblemException TooManyRequests(ThrottleDecision decision) => new(
        429,
        ProblemCodes.RateLimitExceeded,
        "Too many requests. Please slow down and try again shortly.",
        new Dictionary<string, string> { ["Retry-After"] = decision.RetryAfterSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture) });

    private async Task AuthenticateAndRunAsync(HttpContext context, ForgeAccess access, string routePath, bool health, string? apiKey, string rateClass)
    {
        if (!health)
        {
            var scope = context.RequestServices.GetRequiredService<IDataScope>();
            await scope.LimitToAsync(DataScope.SignIn, context.RequestAborted).ConfigureAwait(false);
            var session = apiKey is null
                ? await AuthenticateSessionAsync(context).ConfigureAwait(false)
                : await AuthenticateKeyAsync(context, apiKey).ConfigureAwait(false);
            CountForTenant(session, rateClass);
            var signedIn = session is not null && (!access.IsPublic || routePath == "/session");
            await scope.LimitToAsync(signedIn ? DataScope.ForSession(session!) : PublicScope(context, routePath), context.RequestAborted).ConfigureAwait(false);

            if (session is { MustChangePassword: true } && !PasswordChangeRoutes.Contains(routePath))
            {
                await ProblemResponses.WriteAsync(context, new ForgeProblemException(403, ProblemCodes.PasswordChangeRequired, "You must change your temporary password before using Forge.")).ConfigureAwait(false);
                return;
            }

            if (session is { NeedsTwoStepSetup: true } && !TwoStepSetupRoutes.Contains(routePath))
            {
                await ProblemResponses.WriteAsync(context, new ForgeProblemException(
                    403, ProblemCodes.TwoStepSetupRequired, "Your organization asks for two-step sign-in. Set it up in My Account to continue.")).ConfigureAwait(false);
                return;
            }

            if (BranchGuard.Check(context.Request, access, routePath, session) is { } branchChanged)
            {
                await ProblemResponses.WriteAsync(context, branchChanged).ConfigureAwait(false);
                return;
            }

            if (ClosedBranchGuard.Check(context.Request.Method, access, routePath, session) is { } branchClosed)
            {
                await ProblemResponses.WriteAsync(context, branchClosed).ConfigureAwait(false);
                return;
            }
        }

        await next(context).ConfigureAwait(false);
    }

    /// <summary>What a public operation may see. A webhook's address names its branch, or a secret that finds it.</summary>
    private static DataScope PublicScope(HttpContext context, string routePath)
    {
        var webhook = routePath.StartsWith("/webhooks/", StringComparison.Ordinal);
        return webhook && context.Request.RouteValues["branchId"] is string branchId
            ? DataScope.ForBranch(branchId.Replace(",", string.Empty, StringComparison.Ordinal))
            : webhook || routePath == "/setup" ? DataScope.System : DataScope.SignIn;
    }

    private ForgeProblemException? Check(HttpContext context, ForgeAccess access, bool health, bool webhook, string? apiKey, string rateClass)
    {
        foreach (var value in context.Request.RouteValues.Values)
        {
            if (value is string parameter && (parameter.Length == 0 || parameter.Length > 128 || parameter.AsSpan().IndexOfAny(UnsafeParameterChars) >= 0))
            {
                return new ForgeProblemException(400, ProblemCodes.ValidationError, "Invalid path parameter.");
            }
        }

        if (health)
        {
            return null;
        }

        var request = context.Request;
        var ip = addresses.Resolve(context);
        var sessionToken = request.Cookies[ForgeCookies.Session];
        // A cookie that cannot be a session counts against the address, so made-up values do not open fresh buckets.
        var hasSession = apiKey is null && SessionAuthenticator.HasValidShape(sessionToken);
        var byAddress = rateClass is RatePolicy.Authentication or RatePolicy.Webhook || (apiKey is null && !hasSession);
        var credential = apiKey ?? (byAddress ? null : sessionToken);
        var actor = byAddress ? $"ip:{ip}" : $"{(apiKey is null ? "sess" : "key")}:{AppSecret.Hash(credential!)[..16]}";
        var limitName = apiKey is null ? rateClass : RatePolicy.ApiKey;
        var decision = throttle.Hit($"api:{limitName}:{actor}", RatePolicy.Limit(options.Value.RateLimits, limitName), Window);
        if (decision.Allowed && credential is not null)
        {
            decision = sessions.Check(ip, credential);
        }

        if (!decision.Allowed)
        {
            return TooManyRequests(decision);
        }

        if (apiKey is not null)
        {
            if (!ApiKeyAuthenticator.HasValidShape(apiKey))
            {
                sessions.Record(ip, apiKey, valid: false);
                return ApiKeyAuthenticator.InvalidKey();
            }

            return context.GetEndpoint()?.Metadata.GetMetadata<PublicApi>() is null ? ApiKeyAuthenticator.NotPublic() : null;
        }

        if (!webhook)
        {
            try
            {
                csrf.Validate(request);
            }
            catch (ForgeProblemException ex)
            {
                return ex;
            }
        }

        if (access.IsApiKey)
        {
            return new ForgeProblemException(401, ProblemCodes.Unauthenticated, "Send an API key to use this operation.");
        }

        if (!access.IsPublic && !hasSession)
        {
            return Problem.Unauthenticated();
        }

        return null;
    }

    /// <summary>The route template path below <c>/api/v1</c> (the BFF's <c>route.path</c>), e.g. <c>/members/{id}</c>.</summary>
    private static string RoutePath(HttpContext context)
    {
        var template = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? string.Empty;
        var normalized = "/" + template.TrimStart('/');
        return normalized.StartsWith(ApiPaths.Prefix, StringComparison.Ordinal) ? normalized[ApiPaths.Prefix.Length..] : normalized;
    }
}
