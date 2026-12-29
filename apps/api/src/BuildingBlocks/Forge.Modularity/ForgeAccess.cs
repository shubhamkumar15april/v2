using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Modularity;

/// <summary>
/// Endpoint metadata equivalent to <c>Route.access</c> in api/context.ts: <c>"public"</c>, <c>"session"</c> or a role list.
/// The pipeline uses it for the BFF's ordering (CSRF, cookie presence, password-change gate) and the authorization
/// policy enforces the role list.
/// </summary>
public sealed class ForgeAccess
{
    private ForgeAccess(string policy, IReadOnlyList<string>? roles)
    {
        Policy = policy;
        Roles = roles;
    }

    public string Policy { get; }

    /// <summary>Allowed roles; null for public and session-only routes.</summary>
    public IReadOnlyList<string>? Roles { get; }

    public bool IsPublic => Policy == Policies.Public;

    /// <summary>For a program with an API key and nobody else.</summary>
    public bool IsApiKey => Policy == Policies.ApiKey;

    public static readonly ForgeAccess Public = new(Policies.Public, null);
    public static readonly ForgeAccess Session = new(Policies.Session, null);
    public static readonly ForgeAccess ApiKey = new(Policies.ApiKey, null);
    public static readonly ForgeAccess Owners = new(Policies.Owners, SharedKernel.Common.Roles.Owners);
    public static readonly ForgeAccess Management = new(Policies.Management, SharedKernel.Common.Roles.Management);
    public static readonly ForgeAccess Desk = new(Policies.Desk, SharedKernel.Common.Roles.Desk);
    public static readonly ForgeAccess Payers = new(Policies.Payers, SharedKernel.Common.Roles.Payers);
    public static readonly ForgeAccess Staff = new(Policies.Staff, SharedKernel.Common.Roles.Staff);

    /// <summary>
    /// Applied by the module registry to any <c>/api/v1</c> endpoint mapped without an access declaration: it needs a
    /// session and no role satisfies it, so a forgotten <c>.WithForgeAccess(...)</c> fails closed (401/403), never open.
    /// </summary>
    public static readonly ForgeAccess Deny = new(Policies.Deny, []);

    public bool IsDeny => Policy == Policies.Deny;

    /// <summary>
    /// Whether a signed-in person may use an endpoint. Its permission decides; the role list decides only for an endpoint
    /// outside the permission catalogue, and a test keeps every operation of the contract inside it.
    /// </summary>
    public bool Allows(AuthenticatedSession session, string? permission)
    {
        ArgumentNullException.ThrowIfNull(session);
        return Roles is null || (!IsDeny && (permission is null ? Roles.Contains(session.Role, StringComparer.Ordinal) : session.Can(permission)));
    }

    /// <summary>A custom role list (feature-specific groups such as <c>maintenanceAccess</c>).</summary>
    public static ForgeAccess Custom(string policy, params string[] roles) => new(policy, roles);
}

/// <summary>Endpoint metadata: the permission of the operation, from the catalogue.</summary>
public sealed record OperationAccess(string Key);

/// <summary>Authorization policy names.</summary>
public static class Policies
{
    public const string Public = "forge:public";
    public const string Session = "forge:session";
    public const string ApiKey = "forge:api-key";
    public const string Owners = "forge:owners";
    public const string Management = "forge:management";
    public const string Desk = "forge:desk";
    public const string Payers = "forge:payers";
    public const string Staff = "forge:staff";
    public const string Deny = "forge:deny";

    public static void Register(AuthorizationOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        options.AddPolicy(Session, p => p.RequireAuthenticatedUser());
        options.AddPolicy(ApiKey, p => p.RequireAuthenticatedUser());
        options.AddPolicy(Owners, p => p.RequireAuthenticatedUser().RequireAssertion(context => Allowed(context, ForgeAccess.Owners)));
        options.AddPolicy(Management, p => p.RequireAuthenticatedUser().RequireAssertion(context => Allowed(context, ForgeAccess.Management)));
        options.AddPolicy(Desk, p => p.RequireAuthenticatedUser().RequireAssertion(context => Allowed(context, ForgeAccess.Desk)));
        options.AddPolicy(Payers, p => p.RequireAuthenticatedUser().RequireAssertion(context => Allowed(context, ForgeAccess.Payers)));
        options.AddPolicy(Staff, p => p.RequireAuthenticatedUser().RequireAssertion(context => Allowed(context, ForgeAccess.Staff)));
        options.AddPolicy(Deny, p => p.RequireAuthenticatedUser().RequireAssertion(_ => false));
    }

    internal static bool Allowed(AuthorizationHandlerContext context, ForgeAccess access) =>
        context.Resource is HttpContext http
        && http.RequestServices.GetRequiredService<ICurrentSession>().Session is { } session
        && access.Allows(session, http.GetEndpoint()?.Metadata.GetMetadata<OperationAccess>()?.Key);
}

public static class ForgeAccessEndpointExtensions
{
    /// <summary>Declares the BFF access level of an endpoint and applies the matching authorization policy.</summary>
    public static TBuilder WithForgeAccess<TBuilder>(this TBuilder builder, ForgeAccess access)
        where TBuilder : IEndpointConventionBuilder
    {
        ArgumentNullException.ThrowIfNull(access);
        builder.WithMetadata(access);
        if (access.IsPublic)
        {
            builder.AllowAnonymous();
        }
        else if (access.Roles is null || access.Policy.StartsWith("forge:", StringComparison.Ordinal))
        {
            builder.RequireAuthorization(access.Policy);
        }
        else
        {
            builder.RequireAuthorization(p => p.RequireAuthenticatedUser().RequireAssertion(context => Policies.Allowed(context, access)));
        }

        return builder;
    }
}
