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
    string Currency,
    int Version,
    long OnHand,
    string Status);

public sealed record InventoryPage(IReadOnlyList<InventoryItem> Items, string? NextCursor);

/// <summary><c>POST /inventory</c> response (201): a new item has no stock yet.</summary>
public sealed record InventoryItemCreated(string Id, string Name, long OnHand, string Status, int Version);

/// <summary><c>POST /inventory/{id}/movements</c> response (201).</summary>
public sealed record InventoryMovementCreated(string MovementId, string ItemId, long OnHand, string Status);

public sealed record InventoryCursor(string Name, string Id);
