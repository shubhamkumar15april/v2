using Forge.Api.Auth;
using Forge.Api.Problems;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Security;
using Forge.Modularity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Authentication;
using NodaTime;

namespace Forge.Api.Pipeline;

/// <summary>
/// The per-endpoint part of <c>dispatch()</c>, applied only to endpoints implemented in .NET
/// (requests forwarded to the legacy BFF are left untouched so its own checks run exactly once). Order:
/// path-parameter guard → burst rate limit → origin/CSRF → session-cookie presence → authentication →
/// password-change gate. Role checks follow in the authorization middleware.
/// </summary>
public sealed class ForgeEndpointPipelineMiddleware(
    RequestDelegate next,
    BurstThrottle throttle,
    CsrfProtector csrf,
    ClientAddressResolver addresses,
    ForgeExceptionHandler exceptions)
{
    private static readonly HashSet<string> PasswordChangeRoutes = new(StringComparer.Ordinal)
    {
        "/session", "/auth/logout", "/auth/change-password", "/health",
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
        var problem = Check(context, access, routePath, health, webhook);
        if (problem is not null)
        {
            await ProblemResponses.WriteAsync(context, problem).ConfigureAwait(false);
            return;
        }

        // Errors of .NET-served operations are rendered here, like dispatch()'s catch block, so the BFF's
        // response headers are not replaced by the generic exception-handler middleware.
        try
        {
            await AuthenticateAndRunAsync(context, routePath, health).ConfigureAwait(false);
        }
        catch (Exception ex) when (!context.Response.HasStarted && !context.RequestAborted.IsCancellationRequested)
        {
            await exceptions.TryHandleAsync(context, ex, context.RequestAborted).ConfigureAwait(false);
        }
    }

    private async Task AuthenticateAndRunAsync(HttpContext context, string routePath, bool health)
    {
        if (!health)
        {
            var result = await context.AuthenticateAsync(ForgeAuthenticationHandler.SchemeName).ConfigureAwait(false);
            if (result.Succeeded)
            {
                context.User = result.Principal;
            }

            if (context.Items[ForgeAuthenticationHandler.SessionItemKey] is SharedKernel.Identity.AuthenticatedSession { MustChangePassword: true }
                && !PasswordChangeRoutes.Contains(routePath))
            {
                await ProblemResponses.WriteAsync(context, new ForgeProblemException(403, ProblemCodes.PasswordChangeRequired, "You must change your temporary password before using Forge.")).ConfigureAwait(false);
                return;
            }
        }

        await next(context).ConfigureAwait(false);
    }

    private ForgeProblemException? Check(HttpContext context, ForgeAccess access, string routePath, bool health, bool webhook)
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
        var actorBucket = sessionToken is not null ? $"sess:{AppSecret.Hash(sessionToken)[..16]}" : $"ip:{ip}";
        var isWrite = !(HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method) || HttpMethods.IsOptions(request.Method));
        var isAuthPublic = access.IsPublic && (routePath.StartsWith("/auth/", StringComparison.Ordinal) || routePath.StartsWith("/setup", StringComparison.Ordinal));
        var tier = isAuthPublic ? "auth" : isWrite ? "write" : "read";
        var max = tier switch { "auth" => 30, "write" => 60, _ => 180 };
        var decision = throttle.Hit($"api:{tier}:{(isAuthPublic ? $"ip:{ip}" : actorBucket)}", max, Window);
        if (!decision.Allowed)
        {
            return new ForgeProblemException(
                429,
                ProblemCodes.RateLimitExceeded,
                "Too many requests. Please slow down and try again shortly.",
                new Dictionary<string, string> { ["Retry-After"] = decision.RetryAfterSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture) });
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

        if (!access.IsPublic && !SessionAuthenticator.HasValidShape(sessionToken))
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
