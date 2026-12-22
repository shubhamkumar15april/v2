namespace Forge.Modules.Leads.Domain;

/// <summary>Renewal follow-up rules from leads.ts.</summary>
public static class RenewalRules
{
    /// <summary>Default and allowed width, in days either side of today, of the renewals window.</summary>
    public const int DefaultWindowDays = 14;

    public const int MaxWindowDays = 60;

    /// <summary>Outcomes that keep a follow-up open; any other outcome closes it immediately.</summary>
    public static bool KeepsOpen(string outcome) => outcome is "contacted" or "will_renew";
}
