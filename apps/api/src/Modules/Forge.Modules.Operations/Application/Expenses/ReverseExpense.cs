using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Expenses;

/// <summary>
/// <c>POST /expenses/{id}/void</c>: the expense ledger is append-only, so a void inserts a negative reversing row.
/// Only positive originals can be reversed, and only once (advisory lock against concurrent voids).
/// </summary>
public sealed class ReverseExpense(ICurrentSession currentSession, IUnitOfWork unitOfWork, IExpenseStore store, IAuditWriter audit, IClock clock)
{
    public Task<ExpenseReversed> ExecuteAsync(string originalId, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                await store.LockForReversalAsync(session.BranchId, originalId, ct).ConfigureAwait(false);
                var original = await store.FindAsync(originalId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Expense not found.");
                if (original.ReversesExpenseId is not null || original.AmountMinor <= 0)
                {
                    throw Problem.Conflict("Only positive original expenses can be reversed.");
                }

                if (await store.IsReversedAsync(originalId, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("Expense is already reversed.");
                }

                var id = ForgeId.New("exp");
                await store.InsertAsync(
                    new NewExpense(
                        id, session.BranchId, original.Category, -original.AmountMinor, original.Currency, original.ExpenseDate,
                        original.Supplier, original.Reference, originalId, reason, session.UserId, clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "expense.reversed", "expense", id, new Dictionary<string, object?> { ["reversesExpenseId"] = originalId }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new ExpenseReversed(id, originalId, -original.AmountMinor, reason);
            },
            cancellationToken);
    }
}
