using Forge.Infrastructure.Security;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Hangfire.Dashboard;
using Microsoft.AspNetCore.Authentication;

namespace Forge.Worker;

/// <summary>
/// Hangfire dashboard access: a valid Forge session is required; Owners get full access, Managers read-only,
/// everyone else is denied. Uses the same session validation as the API.
/// </summary>
public sealed class ForgeDashboardAuthorizationFilter : IDashboardAsyncAuthorizationFilter
{
    public async Task<bool> AuthorizeAsync(DashboardContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var http = context.GetHttpContext();
        var result = await http.AuthenticateAsync(ForgeAuthenticationHandler.SchemeName).ConfigureAwait(false);
        return result.Succeeded
            && http.Items[ForgeAuthenticationHandler.SessionItemKey] is AuthenticatedSession { MustChangePassword: false } session
            && Roles.Management.Contains(session.Role);
    }

    public static bool IsReadOnly(DashboardContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        return context.GetHttpContext().Items[ForgeAuthenticationHandler.SessionItemKey] is not AuthenticatedSession { Role: Roles.Owner };
    }
}
