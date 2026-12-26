using Forge.Application.Abstractions;
using Forge.Modules.Organization.Domain;
using Forge.SharedKernel.Common;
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
        var profile = await store.BranchProfileAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var settings = await store.SettingsAsync(branch.Id, [Policies, WorkspacePreferenceKeys.Branch], cancellationToken).ConfigureAwait(false);
        var connectors = await store.ConnectorsAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        return new BranchSettings(
            new SettingsBranch(branch.Id, branch.Name, branch.TimeZone, branch.Currency, branch.DefaultCountryCode, branch.FinancialYearStartMonth, branch.Version,
                profile.Address, profile.UpiVpa, profile.UpiPayeeName),
            settings.GetValueOrDefault(Policies) ?? "{}",
            settings.GetValueOrDefault(WorkspacePreferenceKeys.Branch) ?? "{}",
            [
                Status("Payment provider", connectors.Providers.GetValueOrDefault("payment"), branch.TimeZone, "Provider credentials and webhook secret (M5)"),
                Status("SMS / WhatsApp / email", connectors.Providers.GetValueOrDefault("messaging"), branch.TimeZone, "Channel provider credentials and consent templates (M5)"),
                Status("Biometric / door devices", connectors.Biometric, branch.TimeZone, "TimeWatch iDMS gateway configuration (M5)"),
            ]);
    }

    private static IntegrationStatus Status(string name, ConnectorState? connector, string timeZone, string missing) =>
        connector is { Enabled: true } enabled
            ? new IntegrationStatus(name, StatusText(enabled, timeZone), enabled.LastError)
            : new IntegrationStatus(name, "Not connected", missing);

    /// <summary>The spec §19 wording (<c>connectorStatus()</c>): "Connected" only after a real exchange with the other side.</summary>
    private static string StatusText(ConnectorState state, string timeZone) => state switch
    {
        { LastError.Length: > 0, FailedAt: { } at } => $"Failed on {GymCalendar.GymDay(timeZone, at)}: {state.LastError}",
        { LastError.Length: > 0 } => $"Failed: {state.LastError}",
        { VerifiedAt: { } at } => $"Connected and last verified on {GymCalendar.GymDay(timeZone, at)}",
        _ => "Configured but not verified",
    };
}
