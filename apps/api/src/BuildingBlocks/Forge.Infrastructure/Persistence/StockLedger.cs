using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Infrastructure.Persistence;

/// <inheritdoc cref="IStockLedger"/>
internal sealed class StockLedger(ISqlExecutor sql, IClock clock) : IStockLedger
{
    /// <summary>The largest whole number a JSON reader in JavaScript keeps exact.</summary>
    private const long MaxStock = 9_007_199_254_740_991;

    public async Task<IReadOnlyDictionary<string, long>> OnHandAsync(
        string branchId, IReadOnlyCollection<string> itemIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(itemIds);
        var rows = await sql.QueryAsync(
                """
                SELECT item_id,coalesce(sum(delta),0)::bigint FROM forge.inventory_movements
                WHERE branch_id=$1 AND item_id=ANY($2) GROUP BY item_id
                """,
                [branchId, itemIds.ToArray()],
                row => (Id: row.GetString(0), Quantity: row.GetInt64(1)),
                cancellationToken)
            .ConfigureAwait(false);
        return rows.ToDictionary(row => row.Id, row => row.Quantity, StringComparer.Ordinal);
    }

    public async Task<StockMoved> MoveAsync(StockMovement movement, string? refusal, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(movement);
        var onHand = movement.OnHand + movement.Delta;
        if (onHand < 0)
        {
            throw Problem.Conflict(refusal ?? "Inventory movement would make stock negative.", "negative-stock");
        }

        if (onHand > MaxStock)
        {
            throw Problem.Invalid("Inventory movement exceeds the supported stock range.");
        }

        var id = ForgeId.New("imv");
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.inventory_movements (id,branch_id,item_id,delta,reason,note,created_by,created_at)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                """,
                [
                    id, movement.BranchId, movement.ItemId, (int)movement.Delta, movement.Reason, movement.Note, movement.CreatedBy,
                    clock.GetCurrentInstant(),
                ],
                cancellationToken)
            .ConfigureAwait(false);
        return new StockMoved(id, onHand);
    }
}
