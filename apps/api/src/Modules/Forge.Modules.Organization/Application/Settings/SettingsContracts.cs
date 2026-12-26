namespace Forge.Modules.Organization.Application.Settings;

/// <summary>The branch fields shown in settings.</summary>
public sealed record SettingsBranch(
    string Id,
    string Name,
    string TimeZone,
    string Currency,
    string DefaultCountryCode,
    int FinancialYearStartMonth,
    int Version,
    string? Address,
    string? UpiVpa,
    string? UpiPayeeName);

/// <summary>A connector's status line in settings.</summary>
public sealed record IntegrationStatus(string Name, string Status, string? Missing);

/// <summary>GET/PATCH /settings response.</summary>
public sealed record BranchSettings(SettingsBranch Branch, string PoliciesJson, string PreferencesJson, IReadOnlyList<IntegrationStatus> Integrations);
