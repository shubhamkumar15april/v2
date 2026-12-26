using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.Modularity;
using Forge.Modules.Members.Application;
using Forge.Modules.Members.Application.Members;
using Forge.Modules.Members.Application.Privacy;
using Forge.Modules.Members.Application.Suspensions;
using Forge.Modules.Members.Endpoints;
using Forge.Modules.Members.Infrastructure;

namespace Forge.Modules.Members;

/// <summary>
/// Port of apps/web/src/server/features/members.ts: list, create, read, edit, trainer assignment, history, export,
/// anonymize and delete; suspension from frontdesk.ts and inactive members from renewals.ts (12 operations). Other modules reach member rows through <see cref="IMemberRecords"/>.
/// Enabled by <c>Forge:Migration:Modules:Members</c>.
/// </summary>
public sealed class MembersModule : IForgeModule
{
    public string Name => "Members";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IMembersStore, MembersStore>();
        services.AddScoped<MemberRecords>();
        services.AddScoped<IMemberRecords>(provider => provider.GetRequiredService<MemberRecords>());
        services.AddScoped<ListMembers>();
        services.AddScoped<MemberQueries>();
        services.AddScoped<ListInactiveMembers>();
        services.AddScoped<IMemberSuspensionStore, MemberSuspensionStore>();
        services.AddScoped<MemberSuspensions>();
        services.AddScoped<MemberEditing>();
        services.AddScoped<MemberPrivacy>();
        services.AddScoped<AuthErasureTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<AuthErasureTask>());
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        MemberEndpoints.Map(api);
    }
}
