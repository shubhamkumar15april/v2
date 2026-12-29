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

    /// <summary>The branches the user may use; the member and staff counts are read only when <paramref name="counts"/>.</summary>
    Task<IReadOnlyList<BranchSummary>> BranchesAsync(string currentBranchId, bool owner, string userId, bool counts, CancellationToken cancellationToken);

    /// <summary>One branch as the branch list shows it, without the counts.</summary>
    Task<BranchSummary?> BranchSummaryAsync(string branchId, string currentBranchId, CancellationToken cancellationToken);

    /// <summary>Whether any branch other than this one is open.</summary>
    Task<bool> OtherOpenBranchAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>The audit rows about a branch with one of these actions, newest first.</summary>
    Task<List<BranchHistoryItem>> BranchHistoryAsync(string branchId, IReadOnlyCollection<string> actions, AuditCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>
    /// Counts and sums of every branch for a period, in each branch's own time zone and currency: the period's figures from
    /// the daily rollups, or from the records themselves. <paramref name="onlyBranches"/> limits it to some branches.
    /// </summary>
    Task<IReadOnlyList<BranchOverviewItem>> BranchOverviewAsync(
        Instant now, string period, string currentBranchId, IReadOnlyList<string>? onlyBranches, bool rollups, CancellationToken cancellationToken);

    /// <summary>Until when the daily rollups are complete for every branch; null when one is missing or over 90 minutes old (an hourly rollup, and some slack).</summary>
    Task<Instant?> RollupsAsOfAsync(Instant now, CancellationToken cancellationToken);

    /// <summary>The branch row, locked FOR UPDATE when <paramref name="forUpdate"/>; null when it no longer exists.</summary>
    Task<BranchInfo?> BranchAsync(string branchId, bool forUpdate, CancellationToken cancellationToken);

    /// <summary>Whether a branch other than <paramref name="exceptId"/> has this name, ignoring case.</summary>
    Task<bool> BranchNameTakenAsync(string name, string? exceptId, CancellationToken cancellationToken);

    /// <summary>Whether the branch has any invoice or payment (its currency is then fixed).</summary>
    Task<bool> HasFinancialRecordsAsync(string branchId, CancellationToken cancellationToken);

    Task LockAsync(string key, CancellationToken cancellationToken);

    Task InsertBranchAsync(string id, BranchValues values, Instant createdAt, CancellationToken cancellationToken);

    /// <summary>The branch invoice profile (address, UPI ID, payee name); empty when the branch no longer exists.</summary>
    Task<BranchProfile> BranchProfileAsync(string branchId, CancellationToken cancellationToken);

    Task UpdateBranchAsync(string id, BranchValues values, BranchProfile profile, CancellationToken cancellationToken);

    /// <summary>
    /// Copies policies and workspace preferences, falls back to default policies, puts the branch in its organization and links
    /// everybody with a role in all of it, or (<c>byRole</c>, and without an organization) every active owner; returns how many.
    /// </summary>
    Task<int> SeedBranchAsync(string branchId, string fromBranchId, string userId, string defaultPoliciesJson, string? organizationId, bool byRole, CancellationToken cancellationToken);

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
public sealed record ConnectorStates(ConnectorState? Biometric, IReadOnlyDictionary<string, ConnectorState> Providers);

/// <summary>One connection; <c>FailedAt</c> dates <c>LastError</c> when it is known.</summary>
public sealed record ConnectorState(bool Enabled, string? LastError, Instant? VerifiedAt, Instant? FailedAt = null);
