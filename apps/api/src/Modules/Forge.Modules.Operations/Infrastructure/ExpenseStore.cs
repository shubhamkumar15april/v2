using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Application.Expenses;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from operations.ts (expenses). Amounts are integer minor units.</summary>
internal sealed class ExpenseStore(ISqlExecutor sql) : IExpenseStore
{
    private const string ListSql = """
        SELECT id,category,amount_minor::float8 AS "amountMinor",currency,expense_date AS "expenseDate",created_at AS "createdAt",supplier,reference,
          reverses_expense_id AS "reversesExpenseId",reversal_reason AS "reversalReason"
        FROM forge.expenses WHERE branch_id=$1 AND ($2::date IS NULL OR expense_date >= $2)
          AND ($3::date IS NULL OR expense_date <= $3) AND ($4::text IS NULL OR category=$4)
          AND ($5::text IS NULL OR (category||' '||supplier||' '||coalesce(reference,'')) ILIKE $5)
          AND ($6::date IS NULL OR (expense_date, created_at, id) < ($6::date, $7::timestamptz, $8::text))
        ORDER BY expense_date DESC,created_at DESC,id DESC LIMIT $9
        """;

    private const string SumSql = """
        SELECT coalesce(sum(amount_minor),0)::text AS total
        FROM forge.expenses WHERE branch_id=$1 AND ($2::date IS NULL OR expense_date >= $2)
          AND ($3::date IS NULL OR expense_date <= $3) AND ($4::text IS NULL OR category=$4)
          AND ($5::text IS NULL OR (category||' '||supplier||' '||coalesce(reference,'')) ILIKE $5)
        """;

    private const string InsertSql = """
        INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,reference,reverses_expense_id,reversal_reason,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        """;

    private const string FindSql = """
        SELECT category,amount_minor,currency,expense_date,supplier,reference,reverses_expense_id
        FROM forge.expenses WHERE id=$1 AND branch_id=$2
        """;

    public async Task<List<ExpenseItem>> ListAsync(ExpenseFilter filter, ExpenseCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        var rows = await sql.QueryAsync(
            ListSql,
            [filter.BranchId, filter.From, filter.To, filter.Category, filter.Pattern, after?.ExpenseDate, after?.CreatedAt, after?.Id, take],
            row => new ExpenseItem(
                row.GetString(0),
                row.GetString(1),
                (long)row.GetDouble(2),
                row.GetString(3),
                LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(4)),
                JsTimestamp.Format(row.GetFieldValue<Instant>(5)),
                row.GetString(6),
                row.IsDBNull(7) ? null : row.GetString(7),
                row.IsDBNull(8) ? null : row.GetString(8),
                row.IsDBNull(9) ? null : row.GetString(9)),
            cancellationToken).ConfigureAwait(false);
        return [.. rows];
    }

    public async Task<long> SumAsync(ExpenseFilter filter, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        var total = await sql.QuerySingleAsync(
            SumSql,
            [filter.BranchId, filter.From, filter.To, filter.Category, filter.Pattern],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false);
        return long.Parse(total ?? "0", System.Globalization.CultureInfo.InvariantCulture);
    }

    public Task InsertAsync(NewExpense expense, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(expense);
        return sql.ExecuteAsync(
            InsertSql,
            [
                expense.Id, expense.BranchId, expense.Category, expense.AmountMinor, expense.Currency, expense.ExpenseDate,
                expense.Supplier, expense.Reference, expense.ReversesExpenseId, expense.ReversalReason, expense.CreatedBy, expense.CreatedAt,
            ],
            cancellationToken);
    }

    public Task LockForReversalAsync(string branchId, string expenseId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [$"expense:{branchId}:{expenseId}"], cancellationToken);

    public Task<ExpenseOriginal?> FindAsync(string expenseId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            FindSql,
            [expenseId, branchId],
            row => new ExpenseOriginal(
                row.GetString(0),
                row.GetInt64(1),
                row.GetString(2),
                LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(3)),
                row.GetString(4),
                row.IsDBNull(5) ? null : row.GetString(5),
                row.IsDBNull(6) ? null : row.GetString(6)),
            cancellationToken);

    public async Task<bool> IsReversedAsync(string expenseId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.expenses WHERE reverses_expense_id=$1", [expenseId], _ => true, cancellationToken)
            .ConfigureAwait(false);
}
