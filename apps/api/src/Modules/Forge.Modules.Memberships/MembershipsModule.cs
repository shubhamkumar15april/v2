using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.Modularity;
using Forge.Modules.Memberships.Application.Access;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.Modules.Memberships.Application.Transfers;
using Forge.Modules.Memberships.Application.Writes;
using Forge.Modules.Memberships.Endpoints;
using Forge.Modules.Memberships.Infrastructure;

namespace Forge.Modules.Memberships;

/// <summary>
/// Membership lifecycle and access rules moved out of PL/pgSQL (ADR 0004): <c>member_access_status</c>,
/// <c>append_membership_event</c>, <c>cancel_membership</c>, <c>reconcile_member</c> and
/// <c>run_membership_lifecycle</c>; plus the HTTP operations of memberships.ts (enroll, renew, freeze, resume,
/// cancel, change plan, auto-renew), moving a member to another branch, and the auto-renew run of renewals.ts. Endpoints are enabled by <c>Forge:Migration:Modules:Memberships</c>.
/// </summary>
public sealed class MembershipsModule : IForgeModule
{
    public string Name => "Memberships";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IMembershipLifecycleStore, MembershipLifecycleStore>();
        services.AddScoped<IMemberAccessStore, MemberAccessStore>();
        services.AddScoped<MemberAccessStatuses>();
        services.AddScoped<IMemberAccessStatusReader>(sp => sp.GetRequiredService<MemberAccessStatuses>());
        services.AddScoped<CancelMembership>();
        services.AddScoped<ReconcileMember>();
        services.AddScoped<IMemberLifecycle>(sp => sp.GetRequiredService<ReconcileMember>());
        services.AddScoped<MembershipLifecycleTask>();
        services.AddScoped<IMaintenanceTask>(sp => sp.GetRequiredService<MembershipLifecycleTask>());
        services.AddScoped<IMembershipStore, MembershipStore>();
        services.AddScoped<MembershipWrites>();
        services.AddScoped<IApprovedAction>(sp => sp.GetRequiredService<MembershipWrites>());
        services.AddScoped<IAutoRenewStore, AutoRenewStore>();
        services.AddScoped<AutoRenewals>();
        services.AddScoped<AutoRenewTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<AutoRenewTask>());
        services.AddScoped<PatchMembership>();
        services.AddScoped<ITransferStore, TransferStore>();
        services.AddScoped<TransferMember>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        MembershipEndpoints.Map(api);
    }
}
