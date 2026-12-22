using Forge.Modularity;

namespace Forge.Worker;

/// <summary>
/// Modules whose services the worker needs: maintenance steps (Memberships lifecycle, Billing reconciliation,
/// ADR 0004) and recurring tasks (Integrations reminder dispatch, Members auth-erasure retries).
/// </summary>
public static class WorkerModules
{
    public static IReadOnlyList<IForgeModule> All { get; } =
    [
        new Forge.Modules.Memberships.MembershipsModule(),
        new Forge.Modules.Billing.BillingModule(),
        new Forge.Modules.Integrations.IntegrationsModule(),
        new Forge.Modules.Members.MembersModule(),
    ];
}
