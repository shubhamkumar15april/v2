using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Operations.Application.Expenses;

/// <summary><c>GET /expenses</c>: date, category and text filters with signed keyset cursors (management).</summary>
public sealed class ListExpenses(ICurrentSession currentSession, IKeysetCursorCodec cursors, IExpenseStore store)
{
    public async Task<ExpensePage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "category", "q", "cursor", "limit");
        var session = currentSession.Require();
        var from = Input.QueryDay(query.Get("from"), "from");
        var to = Input.QueryDay(query.Get("to"), "to");
        var category = string.IsNullOrEmpty(query.Get("category")) ? null : query.Get("category");
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("expenses", from, to, category, pattern);
        var after = cursors.Decode<ExpenseCursor>(query.Get("cursor"), filterKey);

        var filter = new ExpenseFilter(session.BranchId, from, to, category, pattern);
        var rows = await store.ListAsync(filter, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new ExpenseCursor(row.ExpenseDate, row.CreatedAt, row.Id));

        // F-08: the net total covers the whole filter; a single page that is the whole result needs no second query.
        var netTotal = after is null && page.NextCursor is null
            ? page.Items.Sum(item => item.AmountMinor)
            : await store.SumAsync(filter, cancellationToken).ConfigureAwait(false);
        return new ExpensePage(page.Items, netTotal, page.NextCursor);
    }
}
