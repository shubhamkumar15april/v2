using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Inventory;

/// <summary>
/// <c>POST /inventory/{id}/movements</c> (management): appends a stock movement under the item's row lock.
/// Stock may never go negative (409 <c>negative-stock</c>).
/// </summary>
public sealed class RecordInventoryMovement(
    ICurrentSession currentSession,
    IUnitOfWork unitOfWork,
    IInventoryStore store,
    IAuditWriter audit,
    IIdempotencyService idempotency,
    IClock clock)
{
    /// <summary>With an <c>Idempotency-Key</c> a retried submit replays the first movement (audit F-07, as F-20 for expenses).</summary>
    public async Task<IdempotentResponse> ExecuteAsync(string itemId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        if (idempotencyKey is null)
        {
            return new IdempotentResponse(201, await ExecuteAsync(itemId, input, cancellationToken).ConfigureAwait(false), "/inventory");
        }

        return await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct => new IdempotentResponse(201, await ExecuteAsync(itemId, input, ct).ConfigureAwait(false), "/inventory"),
            cancellationToken).ConfigureAwait(false);
    }

    public Task<InventoryMovementCreated> ExecuteAsync(string itemId, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var delta = Input.WholeNumber(Input.Get(input, "delta"), "delta", int.MinValue, OperationsRules.MaxInt32);
        if (delta == 0)
        {
            throw Problem.Invalid("Inventory movement delta must be nonzero.");
        }

        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var reorderThreshold = await store.LockItemAsync(itemId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Inventory item not found.");
                var onHand = await store.StockAsync(itemId, session.BranchId, ct).ConfigureAwait(false) + delta;
                if (onHand < 0)
                {
                    throw Problem.Conflict("Inventory movement would make stock negative.", "negative-stock");
                }

                if (onHand > OperationsRules.MaxSafeInteger)
                {
                    throw Problem.Invalid("Inventory movement exceeds the supported stock range.");
                }

                var movementId = ForgeId.New("imv");
                var reason = Input.Optional(Input.Get(input, "reason"), "reason", 64) ?? "count_adjustment";
                var note = Input.Optional(Input.Get(input, "note"), "note", 300);
                await store.InsertMovementAsync(
                    new NewInventoryMovement(movementId, session.BranchId, itemId, delta, reason, note, session.UserId, clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "inventory.movement", "inventory_item", itemId, new Dictionary<string, object?> { ["delta"] = delta, ["onHand"] = onHand }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new InventoryMovementCreated(movementId, itemId, onHand, OperationsRules.StockStatus(onHand, reorderThreshold));
            },
            cancellationToken);
    }
}
