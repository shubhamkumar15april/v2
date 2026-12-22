namespace Forge.Modules.Operations.Domain;

/// <summary>Allowed values and pure rules from operations.ts.</summary>
public static class OperationsRules
{
    public static IReadOnlyList<string> AssetStatuses { get; } = ["in_service", "out_of_service", "retired"];

    public static IReadOnlyList<string> MaintenanceStatuses { get; } = ["open", "in_progress", "done"];

    /// <summary>Roles that may read assets and maintenance tasks (<c>maintenanceAccess</c>).</summary>
    public static IReadOnlyList<string> MaintenanceRoles { get; } = ["owner", "manager", "trainer"];

    public const int MaxInt32 = int.MaxValue;
    public const long MaxSafeInteger = 9_007_199_254_740_991;

    /// <summary>Stock status after a movement: out at zero, low at or below the reorder threshold.</summary>
    public static string StockStatus(long onHand, int reorderThreshold) =>
        onHand == 0 ? "out" : onHand <= reorderThreshold ? "low" : "ok";
}
