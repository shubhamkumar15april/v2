using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Operations.Application.Expenses;

/// <summary>
/// <c>POST /expenses</c>: records a positive expense in the branch currency, dated today in the branch time zone
/// unless <c>expenseDate</c> is given. Validation order: category, amountMinor, expenseDate, supplier, reference.
/// </summary>
public sealed class CreateExpense(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IUnitOfWork unitOfWork,
    IExpenseStore store,
    IAuditWriter audit,
    IIdempotencyService idempotency,
    IClock clock)
{
    /// <summary>With an <c>Idempotency-Key</c> a retried submit replays the first expense (audit F-20).</summary>
    public async Task<IdempotentResponse> ExecuteAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        if (idempotencyKey is null)
        {
            var expense = await ExecuteAsync(input, cancellationToken).ConfigureAwait(false);
            return new IdempotentResponse(201, expense, $"/expenses/{expense.Id}");
        }

        return await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var expense = await ExecuteAsync(input, ct).ConfigureAwait(false);
                return new IdempotentResponse(201, expense, $"/expenses/{expense.Id}");
            },
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<ExpenseCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var id = ForgeId.New("exp");
        var category = Input.RequiredString(Input.Get(input, "category"), "category", 100);
        var amountMinor = Input.WholeNumber(Input.Get(input, "amountMinor"), "amountMinor", 1);
        var expenseDateRaw = Input.Get(input, "expenseDate");
        var expenseDate = Input.IsTruthy(expenseDateRaw)
            ? Input.Day(expenseDateRaw, "expenseDate")
            : GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var supplier = Input.RequiredString(Input.Get(input, "supplier"), "supplier");
                var reference = Input.Optional(Input.Get(input, "reference"), "reference", 128);
                await store.InsertAsync(
                    new NewExpense(
                        id, branch.Id, category, amountMinor, branch.Currency, expenseDate, supplier, reference, null, null,
                        session.UserId, clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync("expense.created", "expense", id, cancellationToken: ct).ConfigureAwait(false);
                return new ExpenseCreated(id, category, amountMinor, branch.Currency, expenseDate);
            },
            cancellationToken).ConfigureAwait(false);
    }
}
