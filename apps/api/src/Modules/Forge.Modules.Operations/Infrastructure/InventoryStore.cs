using Forge.Application.Abstractions;
using Forge.Modules.Operations.Application.Inventory;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from operations.ts (inventory) and backoffice.ts (sale price). Stock is never stored: it is the sum of movements.</summary>
internal sealed class InventoryStore(ISqlExecutor sql) : IInventoryStore
{
    private const string ListSql = """
        SELECT i.id,i.name,i.category,i.unit,i.reorder_threshold AS "reorderThreshold",i.supplier,
          i.unit_cost_minor::float8 AS "unitCostMinor",i.sale_price_minor::float8 AS "salePriceMinor",i.currency,i.version,on_hand.qty::float8 AS "onHand",
          CASE WHEN on_hand.qty<=0 THEN 'out' WHEN on_hand.qty<=i.reorder_threshold THEN 'low' ELSE 'ok' END AS status
        FROM forge.inventory_items i CROSS JOIN LATERAL (SELECT coalesce(sum(delta),0) AS qty
          FROM forge.inventory_movements WHERE item_id=i.id AND branch_id=i.branch_id) on_hand
        WHERE i.branch_id=$1
          AND ($2::text IS NULL OR (i.name||' '||i.category||' '||i.supplier) ILIKE $2)
          AND ($3::text IS NULL OR (i.name, i.id) > ($3::text, $4::text))
        ORDER BY i.name,i.id LIMIT $5
        """;

    private const string InsertItemSql = """
        INSERT INTO forge.inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,currency,version,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10)
        """;

    private const string InsertMovementSql = """
        INSERT INTO forge.inventory_movements (id,branch_id,item_id,delta,reason,note,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        """;

    public async Task<List<InventoryItem>> ListAsync(string branchId, string? pattern, InventoryCursor? after, int take, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
            ListSql,
            [branchId, pattern, after?.Name, after?.Id, take],
            row => new InventoryItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetInt32(4), row.GetString(5),
                (long)row.GetDouble(6), row.IsDBNull(7) ? null : (long)row.GetDouble(7), row.GetString(8), row.GetInt32(9), (long)row.GetDouble(10), row.GetString(11)),
            cancellationToken).ConfigureAwait(false);
        return [.. rows];
    }

    public Task InsertItemAsync(NewInventoryItem item, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(item);
        return sql.ExecuteAsync(
            InsertItemSql,
            [item.Id, item.BranchId, item.Name, item.Category, item.Unit, (int)item.ReorderThreshold, item.Supplier, item.UnitCostMinor, item.Currency, item.CreatedAt],
            cancellationToken);
    }

    public Task<LockedInventoryItem?> LockItemAsync(string itemId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT reorder_threshold,supplier FROM forge.inventory_items WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [itemId, branchId],
            row => (LockedInventoryItem?)new LockedInventoryItem(row.GetInt32(0), row.GetString(1)),
            cancellationToken);

    public async Task<long> StockAsync(string itemId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT coalesce(sum(delta),0) AS stock FROM forge.inventory_movements WHERE item_id=$1 AND branch_id=$2",
            [itemId, branchId],
            row => Convert.ToInt64(row.GetValue(0), System.Globalization.CultureInfo.InvariantCulture),
            cancellationToken).ConfigureAwait(false);

    public Task<SalePriceRow?> LockSalePriceAsync(string itemId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,sale_price_minor,version FROM forge.inventory_items WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [itemId, branchId],
            row => (SalePriceRow?)new SalePriceRow(row.GetString(0), row.IsDBNull(1) ? null : row.GetInt64(1), row.GetInt32(2)),
            cancellationToken);

    public Task UpdateSalePriceAsync(string itemId, long? salePriceMinor, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.inventory_items SET sale_price_minor=$2,version=version+1 WHERE id=$1", [itemId, salePriceMinor], cancellationToken);

    public Task InsertMovementAsync(NewInventoryMovement movement, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(movement);
        return sql.ExecuteAsync(
            InsertMovementSql,
            [movement.Id, movement.BranchId, movement.ItemId, (int)movement.Delta, movement.Reason, movement.Note, movement.CreatedBy, movement.CreatedAt],
            cancellationToken);
    }
}
