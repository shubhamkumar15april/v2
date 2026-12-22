namespace Forge.Modules.Organization.Application.Branches;

/// <summary>A branch the signed-in user can switch to.</summary>
public sealed record BranchSummary(
    string Id,
    string Name,
    string TimeZone,
    string Currency,
    string DefaultCountryCode,
    int FinancialYearStartMonth,
    bool IsDefault,
    int Version,
    bool IsCurrent,
    int ActiveMembers,
    int StaffCount);

/// <summary>GET /branches response.</summary>
public sealed record BranchList(string CurrentBranchId, IReadOnlyList<BranchSummary> Items);

/// <summary>The branch created by POST /branches.</summary>
public sealed record CreatedBranch(
    string Id,
    string Name,
    string TimeZone,
    string Currency,
    string DefaultCountryCode,
    int FinancialYearStartMonth,
    bool IsDefault,
    int ActiveMembers,
    int StaffCount,
    bool IsCurrent);

/// <summary>POST /branches response.</summary>
public sealed record BranchCreated(CreatedBranch Branch);
