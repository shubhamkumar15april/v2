namespace Forge.Modules.Leads.Domain;

/// <summary>The lead funnel (<c>transitions</c> in leads.ts). Moving to the current stage is always allowed.</summary>
public static class LeadStages
{
    private static readonly Dictionary<string, string[]> Transitions = new(StringComparer.Ordinal)
    {
        ["new"] = ["contacted", "lost"],
        ["contacted"] = ["trial_booked", "won", "lost"],
        ["trial_booked"] = ["won", "lost"],
        ["won"] = [],
        ["lost"] = ["contacted"],
    };

    /// <summary>Every stage, in the order the BFF lists them.</summary>
    public static readonly IReadOnlyList<string> All = ["new", "contacted", "trial_booked", "won", "lost"];

    public static bool CanMove(string from, string to) =>
        from == to || (Transitions.TryGetValue(from, out var next) && next.Contains(to));
}
