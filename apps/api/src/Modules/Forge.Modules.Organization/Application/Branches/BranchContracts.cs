using System.Text.Json.Serialization;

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
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? ActiveMembers,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? StaffCount,
    string? Address,
    string? UpiVpa,
    string? UpiPayeeName,
    string? ClosedAt,
    bool OnlinePayments);

/// <summary>
/// The branch invoice profile: the address printed on invoices and the UPI ID (VPA) and payee name of the desk's
/// payment QR. Null means not set.
/// </summary>
public sealed record BranchProfile(string? Address, string? UpiVpa, string? UpiPayeeName)
{
    public static readonly BranchProfile Empty = new(null, null, null);
}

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

/// <summary>One change to a branch or its set-up; metadata is the stored jsonb as text.</summary>
public sealed record BranchHistoryItem(string Id, string OccurredAt, string Action, string? ActorName, string ActorRole, string MetadataJson);

/// <summary>GET /branches/{id}/history response.</summary>
public sealed record BranchHistoryPage(IReadOnlyList<BranchHistoryItem> Items, string? NextCursor);

/// <summary>One branch's figures for the period. Money is in the branch's own currency.</summary>
public sealed record BranchOverviewItem(
    string BranchId,
    string Name,
    string Currency,
    bool IsCurrent,
    string? ClosedAt,
    string FromDay,
    string ToDay,
    int ActiveMembers,
    int CheckIns,
    double PaymentsMinor,
    double RefundsMinor,
    double ExpensesMinor,
    int NewMembers,
    int Renewals,
    int ExpiringSoon,
    int ClassBooked,
    int ClassCapacity,
    int OpenIncidents);

/// <summary>The sum of the branches that share a currency. Money is never added up across currencies.</summary>
public sealed record BranchOverviewTotal(
    string Currency,
    int Branches,
    int ActiveMembers,
    int CheckIns,
    double PaymentsMinor,
    double RefundsMinor,
    double ExpensesMinor,
    int NewMembers,
    int Renewals,
    int ExpiringSoon,
    int ClassBooked,
    int ClassCapacity,
    int OpenIncidents)
{
    /// <summary>One total for each currency, in the order the branches come.</summary>
    public static IReadOnlyList<BranchOverviewTotal> Of(IReadOnlyList<BranchOverviewItem> items) =>
    [
        .. items.GroupBy(i => i.Currency, StringComparer.Ordinal).Select(g => new BranchOverviewTotal(
            g.Key,
            g.Count(),
            g.Sum(i => i.ActiveMembers),
            g.Sum(i => i.CheckIns),
            g.Sum(i => i.PaymentsMinor),
            g.Sum(i => i.RefundsMinor),
            g.Sum(i => i.ExpensesMinor),
            g.Sum(i => i.NewMembers),
            g.Sum(i => i.Renewals),
            g.Sum(i => i.ExpiringSoon),
            g.Sum(i => i.ClassBooked),
            g.Sum(i => i.ClassCapacity),
            g.Sum(i => i.OpenIncidents))),
    ];
}

/// <summary>GET /branches/overview response. <c>Source</c> is "rollup" or "live"; <c>AsOf</c> is until when the period's figures count.</summary>
public sealed record BranchOverview(
    string Period, string GeneratedAt, string Source, string AsOf, IReadOnlyList<BranchOverviewItem> Items, IReadOnlyList<BranchOverviewTotal> Totals);
