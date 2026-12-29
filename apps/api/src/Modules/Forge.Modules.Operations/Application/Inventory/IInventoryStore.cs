using NodaTime;

namespace Forge.Modules.Operations.Application.Inventory;

public interface IInventoryStore
{
    Task<List<InventoryItem>> ListAsync(string branchId, string? pattern, InventoryCursor? after, int take, CancellationToken cancellationToken);

    Task InsertItemAsync(NewInventoryItem item, CancellationToken cancellationToken);

    /// <summary>Locks the item row and returns its reorder threshold and supplier, or null when it is not in the branch.</summary>
    Task<LockedInventoryItem?> LockItemAsync(string itemId, string branchId, CancellationToken cancellationToken);

    /// <summary>Locks the item row and returns its sale price, or null when it is not in the branch.</summary>
    Task<SalePriceRow?> LockSalePriceAsync(string itemId, string branchId, CancellationToken cancellationToken);

    Task UpdateSalePriceAsync(string itemId, long? salePriceMinor, CancellationToken cancellationToken);
}

public sealed record LockedInventoryItem(int ReorderThreshold, string Supplier);

public sealed record NewInventoryItem(
    string Id, string BranchId, string Name, string Category, string Unit, long ReorderThreshold, string Supplier,
    long UnitCostMinor, string Currency, Instant CreatedAt);
