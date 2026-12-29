namespace Forge.Application.Abstractions;

/// <summary>A change of stock. <c>OnHand</c> is what <see cref="IStockLedger.OnHandAsync"/> said, before this movement.</summary>
public sealed record StockMovement(
    string BranchId, string ItemId, long OnHand, long Delta, string Reason, string? Note, string CreatedBy);

/// <summary>The movement written, and what is left after it.</summary>
public sealed record StockMoved(string MovementId, long OnHand);

/// <summary>
/// Stock is never stored: it is the sum of an item's movements. Lock the items first, so nobody changes it meanwhile
/// (services/stock.ts).
/// </summary>
public interface IStockLedger
{
    /// <summary>Stock on hand by item id; an item that never moved is absent.</summary>
    Task<IReadOnlyDictionary<string, long>> OnHandAsync(string branchId, IReadOnlyCollection<string> itemIds, CancellationToken cancellationToken);

    /// <summary>
    /// Moves stock in or out: a delivery, a count or a sale. The one place that writes a movement, so stock can never go below
    /// zero whichever way it moves (409 <c>negative-stock</c>, with <paramref name="refusal"/> as its message when given).
    /// </summary>
    Task<StockMoved> MoveAsync(StockMovement movement, string? refusal, CancellationToken cancellationToken);
}
