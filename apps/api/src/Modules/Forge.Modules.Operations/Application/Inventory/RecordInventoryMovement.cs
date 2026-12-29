using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Application.Expenses;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Inventory;

/// <summary>
/// <c>POST /inventory/{id}/movements</c> (management): appends a stock movement under the item's row lock.
/// Stock may never go negative (409 <c>negative-stock</c>). What a delivery cost (<c>cost</c>, WF-51) is recorded with it, as an
/// expense in the same transaction.
/// </summary>
public sealed class RecordInventoryMovement(
    ICurrentSession currentSession,
    IUnitOfWork unitOfWork,
    IInventoryStore store,
    IStockLedger stock,
    IExpenseStore expenses,
    IBranchDirectory branches,
    IAuditWriter audit,
    IIdempotencyService idempotency,
    IApprovals approvals,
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

        var rawCost = Input.Get(input, "cost");
        JsonElement? cost = Input.IsNullish(rawCost) ? null : Input.RequireObject(rawCost!.Value);
        if (cost is not null && delta < 0)
        {
            throw Problem.Invalid("Only stock coming in can have a cost.");
        }

        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var branch = cost is null ? null : await branches.CurrentAsync(ct).ConfigureAwait(false);
                var item = await store.LockItemAsync(itemId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Inventory item not found.");
                var before = await stock.OnHandAsync(session.BranchId, [itemId], ct).ConfigureAwait(false);
                var reason = Input.Optional(Input.Get(input, "reason"), "reason", 64) ?? "count_adjustment";
                var note = Input.Optional(Input.Get(input, "note"), "note", 300);
                var (movementId, onHand) = await stock.MoveAsync(
                    new StockMovement(session.BranchId, itemId, before.GetValueOrDefault(itemId), delta, reason, note, session.UserId), null, ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync(
                    "inventory.movement", "inventory_item", itemId, new Dictionary<string, object?> { ["delta"] = delta, ["onHand"] = onHand }, cancellationToken: ct)
                    .ConfigureAwait(false);
                string? expenseId = null;
                if (cost is { } paid && branch is not null)
                {
                    expenseId = ForgeId.New("exp");
                    var amountMinor = Input.WholeNumber(Input.Get(paid, "amountMinor"), "amountMinor", 1);
                    if (await approvals.OverLimitAsync(ApprovalKinds.Expense, amountMinor, branch.Currency, ct).ConfigureAwait(false))
                    {
                        throw Problem.Conflict(
                            "This cost needs a second person. Save the delivery without its cost, then add the cost under Expenses.", "approval-required");
                    }

                    var supplier = Input.Optional(Input.Get(paid, "supplier"), "supplier") ?? item.Supplier;
                    var reference = Input.Optional(Input.Get(paid, "reference"), "reference", 128);
                    var now = clock.GetCurrentInstant();
                    await expenses.InsertAsync(
                        new NewExpense(
                            expenseId, branch.Id, "Stock purchase", amountMinor, branch.Currency, GymCalendar.GymDay(branch.TimeZone, now), supplier, reference,
                            null, null, session.UserId, now),
                        ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                        "expense.created", "expense", expenseId, new Dictionary<string, object?> { ["movementId"] = movementId }, cancellationToken: ct)
                        .ConfigureAwait(false);
                }

                return new InventoryMovementCreated(movementId, expenseId, itemId, onHand, OperationsRules.StockStatus(onHand, item.ReorderThreshold));
            },
            cancellationToken);
    }
}
