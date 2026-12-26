using Forge.Application.Abstractions;
using Forge.Modules.Billing.Application.Sales;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>SQL from backoffice.ts (product sales).</summary>
internal sealed class CounterSaleStore(ISqlExecutor sql) : ICounterSaleStore
{
    private const string LockItemsSql = """
        SELECT id,name,sale_price_minor,currency FROM forge.inventory_items
        WHERE branch_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE
        """;

    private const string OnHandSql = """
        SELECT item_id,coalesce(sum(delta),0)::bigint FROM forge.inventory_movements
        WHERE branch_id=$1 AND item_id=ANY($2) GROUP BY item_id
        """;

    private const string InsertMovementSql = """
        INSERT INTO forge.inventory_movements (id,branch_id,item_id,delta,reason,note,created_by,created_at)
        VALUES ($1,$2,$3,$4,'sale',$5,$6,$7)
        """;

    public Task<IReadOnlyList<SaleItemRow>> LockItemsAsync(string branchId, IReadOnlyList<string> itemIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            LockItemsSql,
            [branchId, itemIds.ToArray()],
            row => new SaleItemRow(row.GetString(0), row.GetString(1), row.IsDBNull(2) ? null : row.GetInt64(2), row.GetString(3)),
            cancellationToken);

    public async Task<IReadOnlyDictionary<string, long>> OnHandAsync(string branchId, IReadOnlyList<string> itemIds, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(OnHandSql, [branchId, itemIds.ToArray()], row => (Id: row.GetString(0), Quantity: row.GetInt64(1)), cancellationToken)
            .ConfigureAwait(false);
        return rows.ToDictionary(row => row.Id, row => row.Quantity, StringComparer.Ordinal);
    }

    public Task InsertMovementAsync(SaleMovement movement, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(movement);
        return sql.ExecuteAsync(
            InsertMovementSql,
            [movement.Id, movement.BranchId, movement.ItemId, (int)movement.Delta, movement.InvoiceNumber, movement.CreatedBy, movement.CreatedAt],
            cancellationToken);
    }
}
