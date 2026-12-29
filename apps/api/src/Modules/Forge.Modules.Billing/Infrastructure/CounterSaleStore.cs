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

    public Task<IReadOnlyList<SaleItemRow>> LockItemsAsync(string branchId, IReadOnlyList<string> itemIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            LockItemsSql,
            [branchId, itemIds.ToArray()],
            row => new SaleItemRow(row.GetString(0), row.GetString(1), row.IsDBNull(2) ? null : row.GetInt64(2), row.GetString(3)),
            cancellationToken);
}
