using NodaTime;

namespace Forge.Modules.Operations.Application.Expenses;

public interface IExpenseStore
{
    /// <summary>Newest first; returns up to <paramref name="take"/> rows after <paramref name="after"/>.</summary>
    Task<List<ExpenseItem>> ListAsync(ExpenseFilter filter, ExpenseCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>Net total of every expense matching <paramref name="filter"/>, across all pages (audit F-08).</summary>
    Task<long> SumAsync(ExpenseFilter filter, CancellationToken cancellationToken);

    Task InsertAsync(NewExpense expense, CancellationToken cancellationToken);

    /// <summary>Serializes reversals of one expense (transaction-scoped advisory lock).</summary>
    Task LockForReversalAsync(string branchId, string expenseId, CancellationToken cancellationToken);

    Task<ExpenseOriginal?> FindAsync(string expenseId, string branchId, CancellationToken cancellationToken);

    Task<bool> IsReversedAsync(string expenseId, CancellationToken cancellationToken);
}

public sealed record ExpenseFilter(string BranchId, string? From, string? To, string? Category, string? Pattern);

public sealed record ExpenseOriginal(
    string Category, long AmountMinor, string Currency, string ExpenseDate, string Supplier, string? Reference, string? ReversesExpenseId);

public sealed record NewExpense(
    string Id,
    string BranchId,
    string Category,
    long AmountMinor,
    string Currency,
    string ExpenseDate,
    string Supplier,
    string? Reference,
    string? ReversesExpenseId,
    string? ReversalReason,
    string CreatedBy,
    Instant CreatedAt);
