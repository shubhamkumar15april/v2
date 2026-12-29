using Forge.Modularity;

namespace Forge.Worker;

/// <summary>
/// Modules whose services the worker needs: maintenance steps (Memberships lifecycle, Billing reconciliation,
/// ADR 0004) and recurring tasks (Memberships auto-renew, Integrations reminder dispatch, Billing refund checks, Biometrics punch fetch, Members auth-erasure retries, Reports job health, Identity expired roles).
/// </summary>
public static class WorkerModules
{
    public static IReadOnlyList<IForgeModule> All { get; } =
    [
        new Forge.Modules.Memberships.MembershipsModule(),
        new Forge.Modules.Billing.BillingModule(),
        new Forge.Modules.Integrations.IntegrationsModule(),
        new Forge.Modules.Biometrics.BiometricsModule(),
        new Forge.Modules.Members.MembersModule(),
        new Forge.Modules.Reports.ReportsModule(),
        new Forge.Modules.Identity.IdentityModule(),
    ];
}
