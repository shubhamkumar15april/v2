using NodaTime;

namespace Forge.Modules.Privacy.Domain;

/// <summary>
/// Members with health assessments become retention candidates once nothing is current and their last membership
/// ended at least three years ago (<c>(today - interval '3 years')::date</c>; 29 February maps to 28 February).
/// </summary>
public static class RetentionPolicy
{
    public const int RetentionYears = 3;

    public static LocalDate LastEndCutoff(LocalDate today) => today.PlusYears(-RetentionYears);
}
