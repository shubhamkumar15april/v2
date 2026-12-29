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
    IApprovals approvals,
    IClock clock) : IApprovedAction
{
    public string Kind => ApprovalKinds.Expense;

    /// <summary>
    /// With an <c>Idempotency-Key</c> a retried submit replays the first expense (audit F-20). An amount over the
    /// organization's limit waits for a second person instead.
    /// </summary>
    public async Task<IdempotentResponse> ExecuteAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var category = Input.RequiredString(Input.Get(input, "category"), "category", 100);
        var amountMinor = Input.WholeNumber(Input.Get(input, "amountMinor"), "amountMinor", 1);
        var expenseDate = Input.Get(input, "expenseDate");
        var expense = new AskedExpense(
            category,
            amountMinor,
            branch.Currency,
            Input.IsTruthy(expenseDate) ? Input.Day(expenseDate, "expenseDate") : GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()),
            Input.RequiredString(Input.Get(input, "supplier"), "supplier"),
            Input.Optional(Input.Get(input, "reference"), "reference", 128));
        return idempotencyKey is null
            ? await unitOfWork.InTransactionAsync(ct => SaveAsync(expense, ct), cancellationToken).ConfigureAwait(false)
            : await idempotency.ExecuteAsync(idempotencyKey, "POST", path, input, ct => SaveAsync(expense, ct), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>An approved expense is recorded in the name of the person who asked.</summary>
    public async Task<Func<CancellationToken, Task<object?>>?> CarryOutAsync(JsonElement payload, string askedBy, CancellationToken cancellationToken)
    {
        await WriteAsync(payload.Deserialize<AskedExpense>(JsonSerializerOptions.Web)!, askedBy, cancellationToken).ConfigureAwait(false);
        return null;
    }

    private async Task<IdempotentResponse> SaveAsync(AskedExpense expense, CancellationToken ct)
    {
        var session = currentSession.Require();
        if (await approvals.OverLimitAsync(Kind, expense.AmountMinor, expense.Currency, ct).ConfigureAwait(false))
        {
            var waiting = await approvals.AskAsync(
                    new NewApproval(
                        Kind, session.BranchId, $"{expense.Category}, {expense.Supplier}", expense, Reason: expense.Reference, AmountMinor: expense.AmountMinor,
                        Currency: expense.Currency),
                    ct)
                .ConfigureAwait(false);
            return new IdempotentResponse(202, new ApprovalRequested(waiting));
        }

        var saved = await WriteAsync(expense, session.UserId, ct).ConfigureAwait(false);
        return new IdempotentResponse(201, saved, $"/expenses/{saved.Id}");
    }

    private async Task<ExpenseCreated> WriteAsync(AskedExpense expense, string createdBy, CancellationToken ct)
    {
        var id = ForgeId.New("exp");
        await store.InsertAsync(
                new NewExpense(
                    id, currentSession.Require().BranchId, expense.Category, expense.AmountMinor, expense.Currency, expense.ExpenseDate, expense.Supplier,
                    expense.Reference, null, null, createdBy, clock.GetCurrentInstant()),
                ct)
            .ConfigureAwait(false);
        await audit.WriteAsync("expense.created", "expense", id, cancellationToken: ct).ConfigureAwait(false);
        return new ExpenseCreated(id, expense.Category, expense.AmountMinor, expense.Currency, expense.ExpenseDate);
    }

    private sealed record AskedExpense(string Category, long AmountMinor, string Currency, string ExpenseDate, string Supplier, string? Reference);
}
