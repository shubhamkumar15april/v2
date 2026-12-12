using Forge.Api.Problems;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;

namespace Forge.Api.Auth;

/// <summary>
/// Renders authorization failures like the BFF: no session → 401 <c>unauthenticated</c>,
/// wrong role → 403 <c>forbidden</c> (problem+json), instead of ASP.NET Core challenge/forbid redirects.
/// </summary>
public sealed class ProblemAuthorizationResultHandler : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _default = new();

    public async Task HandleAsync(RequestDelegate next, HttpContext context, AuthorizationPolicy policy, PolicyAuthorizationResult authorizeResult)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(authorizeResult);
        if (authorizeResult.Challenged)
        {
            await ProblemResponses.WriteAsync(context, Problem.Unauthenticated()).ConfigureAwait(false);
            return;
        }

        if (authorizeResult.Forbidden)
        {
            await ProblemResponses.WriteAsync(context, Problem.Forbidden()).ConfigureAwait(false);
            return;
        }

        await _default.HandleAsync(next, context, policy, authorizeResult).ConfigureAwait(false);
    }
}
