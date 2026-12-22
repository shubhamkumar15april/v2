using NodaTime;

namespace Forge.Modules.Memberships.Domain;

/// <summary>A membership as far as the access rule needs it.</summary>
public sealed record MembershipPeriod(string Status, LocalDate StartDate, LocalDate EndDate);

/// <summary>
/// <c>forge.member_access_status(branch, member, day)</c> as a pure rule. The first match wins:
/// anonymized → active (an active membership covers the day, or ended at most <c>graceDays</c> before it) → frozen → scheduled (starts after the day) →
/// expired (any membership at all) → none.
/// </summary>
public static class MemberAccess
{
    public static string Status(string memberStatus, IReadOnlyCollection<MembershipPeriod> memberships, LocalDate day, int graceDays = 0)
    {
        ArgumentNullException.ThrowIfNull(memberships);
        if (memberStatus == "anonymized")
        {
            return "anonymized";
        }

        if (memberships.Any(m => m.Status == "active" && m.StartDate <= day && m.EndDate.PlusDays(graceDays) >= day))
        {
            return "active";
        }

        if (memberships.Any(m => m.Status == "frozen"))
        {
            return "frozen";
        }

        if (memberships.Any(m => m.Status == "scheduled" && m.StartDate > day))
        {
            return "scheduled";
        }

        return memberships.Count > 0 ? "expired" : "none";
    }
}
