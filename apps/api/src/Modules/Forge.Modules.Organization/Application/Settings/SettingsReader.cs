using Forge.Application.Abstractions;
using Forge.Modules.Organization.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Settings;

/// <summary><c>settings()</c> (admin.ts): the branch, its policy and preference JSON, and connector status.</summary>
public sealed class SettingsReader(IOrganizationStore store)
{
    private const string Policies = "policies";

    public async Task<BranchSettings> ReadAsync(string branchId, CancellationToken cancellationToken)
    {
        var branch = await store.BranchAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Branch not found.");
        var settings = await store.SettingsAsync(branch.Id, [Policies, WorkspacePreferenceKeys.Branch], cancellationToken).ConfigureAwait(false);
        var connectors = await store.ConnectorsAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        return new BranchSettings(
            new SettingsBranch(branch.Id, branch.Name, branch.TimeZone, branch.Currency, branch.DefaultCountryCode, branch.FinancialYearStartMonth, branch.Version),
            settings.GetValueOrDefault(Policies) ?? "{}",
            settings.GetValueOrDefault(WorkspacePreferenceKeys.Branch) ?? "{}",
            [
                Status("Payment provider", connectors.Providers.GetValueOrDefault("payment"), "Provider credentials and webhook secret (M5)"),
                Status("SMS / WhatsApp / email", connectors.Providers.GetValueOrDefault("messaging"), "Channel provider credentials and consent templates (M5)"),
                Status("Biometric / door devices", connectors.Biometric, "TimeWatch iDMS gateway configuration (M5)"),
                Status("Accounting export", connectors.Providers.GetValueOrDefault("accounting"), "Accountant format profile (M5)"),
            ]);
    }

    private static IntegrationStatus Status(string name, (bool Enabled, string? LastError)? connector, string missing) =>
        connector is { Enabled: true } enabled
            ? new IntegrationStatus(name, "Connected", enabled.LastError)
            : new IntegrationStatus(name, "Not connected", missing);
}
