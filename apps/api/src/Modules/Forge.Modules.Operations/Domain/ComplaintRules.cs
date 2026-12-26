namespace Forge.Modules.Operations.Domain;

/// <summary>Complaint values and the allowed status moves (WF-48, complaints.ts).</summary>
public static class ComplaintRules
{
    public static readonly IReadOnlyList<string> Categories = ["facility", "equipment", "staff", "class", "billing", "other"];

    public static readonly IReadOnlyList<string> Priorities = ["low", "normal", "high"];

    public static readonly IReadOnlyList<string> Statuses = ["open", "in_progress", "resolved", "closed"];

    /// <summary>A closed complaint is final; a resolved one can be reopened. Staying in place is always allowed.</summary>
    public static bool CanMove(string from, string to) => from == to || from switch
    {
        "open" => to is "in_progress" or "resolved" or "closed",
        "in_progress" => to is "open" or "resolved" or "closed",
        "resolved" => to is "in_progress" or "closed",
        _ => false,
    };

    /// <summary>Resolved and closed complaints carry a resolution and a resolution time.</summary>
    public static bool IsSettled(string status) => status is "resolved" or "closed";

    /// <summary>Where a status sorts in the list: open first, then in progress, then the rest.</summary>
    public static int ListRank(string status) => status switch { "open" => 0, "in_progress" => 1, _ => 2 };

    /// <summary>The status as messages show it ("in progress").</summary>
    public static string Label(string status) => status.Replace('_', ' ');
}
