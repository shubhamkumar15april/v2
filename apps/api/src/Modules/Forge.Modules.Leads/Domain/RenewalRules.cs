namespace Forge.Modules.Leads.Domain;

/// <summary>Renewal follow-up rules from leads.ts.</summary>
public static class RenewalRules
{
    /// <summary>The widest renewals window that can be asked for, in days either side of today.</summary>
    public const int MaxWindowDays = 60;

    /// <summary>Outcomes that keep a follow-up open; any other outcome closes it immediately.</summary>
    public static bool KeepsOpen(string outcome) => outcome is "contacted" or "will_renew";
}
