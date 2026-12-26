namespace Forge.Modules.Operations.Application.Inventory;

/// <summary>One row of <c>GET /inventory</c>: stock on hand is the sum of movements; status is out, low or ok.</summary>
public sealed record InventoryItem(
    string Id,
    string Name,
    string Category,
    string Unit,
    int ReorderThreshold,
    string Supplier,
    long UnitCostMinor,
    long? SalePriceMinor,
    string Currency,
    int Version,
    long OnHand,
    string Status);

public sealed record InventoryPage(IReadOnlyList<InventoryItem> Items, string? NextCursor);

/// <summary><c>POST /inventory</c> response (201): a new item has no stock yet.</summary>
public sealed record InventoryItemCreated(string Id, string Name, long OnHand, string Status, int Version);

/// <summary><c>POST /inventory/{id}/movements</c> response (201). The expense is the delivery's cost, when one was given.</summary>
public sealed record InventoryMovementCreated(string MovementId, string? ExpenseId, string ItemId, long OnHand, string Status);

/// <summary>An item's sale price, row-locked for a change; null means not for sale.</summary>
public sealed record SalePriceRow(string Id, long? SalePriceMinor, int Version);

/// <summary><c>PUT /inventory/{id}/sale-price</c>.</summary>
public sealed record SalePriceSet(string ItemId, long? SalePriceMinor);

public sealed record InventoryCursor(string Name, string Id);
