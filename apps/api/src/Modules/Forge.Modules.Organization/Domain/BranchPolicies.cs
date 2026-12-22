namespace Forge.Modules.Organization.Domain;

/// <summary>Branch policy defaults and limits (features/branches.ts <c>defaultPolicies</c>, admin.ts settings checks).</summary>
public static class BranchPolicies
{
    /// <summary>The policies a new branch starts with when the current branch has none to copy.</summary>
    public const string DefaultJson =
        """{"maxFreezeDays":30,"graceDays":0,"duplicateCheckInMinutes":60,"renewalWindowDays":14,"bookingWindowDays":14}""";

    /// <summary>The upper bound of each numeric policy (all start at 0), in the order the BFF checks them.</summary>
    public static readonly IReadOnlyList<(string Key, int Maximum)> Limits =
    [
        ("maxFreezeDays", 365),
        ("graceDays", 90),
        ("duplicateCheckInMinutes", 1440),
        ("renewalWindowDays", 365),
        ("bookingWindowDays", 365),
    ];
}
