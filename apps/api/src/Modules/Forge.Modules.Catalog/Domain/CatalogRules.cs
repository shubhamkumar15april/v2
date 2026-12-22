namespace Forge.Modules.Catalog.Domain;

/// <summary>Allowed values and limits for trainers and plans (catalog.ts).</summary>
public static class CatalogRules
{
    public static readonly IReadOnlyList<string> TrainerStatuses = ["active", "inactive"];

    /// <summary>Upper bound for plan duration and freeze days (100 years).</summary>
    public const long MaxDays = 36600;

    /// <summary>The ISO 4217 shape the BFF accepts after upper-casing: exactly three ASCII letters.</summary>
    public static bool IsCurrencyCode(string value) =>
        value.Length == 3 && value.All(c => c is >= 'A' and <= 'Z');
}
