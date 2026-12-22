using Forge.Application.Abstractions;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using NodaTime;

namespace Forge.Modules.Organization.Application;

/// <summary>Queries for branches, settings, preferences, the overview counters and the audit log (admin.ts).</summary>
public interface IOrganizationStore
{
    Task<OverviewCounts> OverviewAsync(string branchId, string today, string timeZone, bool owner, string userId, CancellationToken cancellationToken);

    Task<IReadOnlyList<BranchSummary>> BranchesAsync(string currentBranchId, bool owner, string userId, CancellationToken cancellationToken);

    /// <summary>The branch row, locked FOR UPDATE when <paramref name="forUpdate"/>; null when it no longer exists.</summary>
    Task<BranchInfo?> BranchAsync(string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task<bool> BranchNameTakenAsync(string name, CancellationToken cancellationToken);

    /// <summary>Whether the branch has any invoice or payment (its currency is then fixed).</summary>
    Task<bool> HasFinancialRecordsAsync(string branchId, CancellationToken cancellationToken);

    Task LockAsync(string key, CancellationToken cancellationToken);

    Task InsertBranchAsync(string id, BranchValues values, Instant createdAt, CancellationToken cancellationToken);

    Task UpdateBranchAsync(string id, BranchValues values, CancellationToken cancellationToken);

    /// <summary>Copies policies and workspace preferences, falls back to default policies, and links every active owner; returns the owner count.</summary>
    Task<int> SeedBranchAsync(string branchId, string fromBranchId, string userId, string defaultPoliciesJson, CancellationToken cancellationToken);

    /// <summary>Setting values (jsonb as text) by key.</summary>
    Task<IReadOnlyDictionary<string, string>> SettingsAsync(string branchId, IReadOnlyCollection<string> keys, CancellationToken cancellationToken);

    Task WriteSettingAsync(string branchId, string key, string valueJson, string userId, CancellationToken cancellationToken);

    Task<bool> DeleteSettingAsync(string branchId, string key, CancellationToken cancellationToken);

    Task<ConnectorStates> ConnectorsAsync(string branchId, CancellationToken cancellationToken);

    Task<List<AuditEventItem>> AuditAsync(AuditFilter filter, AuditCursor? after, int take, CancellationToken cancellationToken);
}

/// <summary>Validated branch fields.</summary>
public sealed record BranchValues(string Name, string TimeZone, string Currency, string DefaultCountryCode, int FinancialYearStartMonth);

/// <summary>Whether each connector is enabled and its last error.</summary>
public sealed record ConnectorStates(
    (bool Enabled, string? LastError)? Biometric,
    IReadOnlyDictionary<string, (bool Enabled, string? LastError)> Providers);
