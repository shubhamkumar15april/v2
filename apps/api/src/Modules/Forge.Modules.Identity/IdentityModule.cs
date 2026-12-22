using Forge.Modularity;
using Forge.Modules.Identity.Application;
using Forge.Modules.Identity.Endpoints;
using Forge.Modules.Identity.Infrastructure;

namespace Forge.Modules.Identity;

/// <summary>
/// Port of apps/web/src/server/features/identity (setup, sign-in, sessions, MFA) and the accounts half of admin.ts
/// (21 operations). During coexistence sign-in still goes through Supabase Auth exactly as the BFF does, so sessions
/// stay valid on both backends. Enabled by <c>Forge:Migration:Modules:Identity</c>.
/// </summary>
public sealed class IdentityModule : IForgeModule
{
    public string Name => "Identity";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IIdentityStore, IdentityStore>();
        services.AddScoped<SessionIssuer>();
        services.AddScoped<Sessions>();
        services.AddScoped<Mfa>();
        services.AddScoped<Accounts>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        IdentityEndpoints.Map(api);
    }
}
