namespace Forge.Modules.Operations.Application.Expenses;

/// <summary>One row of <c>GET /expenses</c>; reversals carry a negative amount and point at the original.</summary>
public sealed record ExpenseItem(
    string Id,
    string Category,
    long AmountMinor,
    string Currency,
    string ExpenseDate,
    string CreatedAt,
    string Supplier,
    string? Reference,
    string? ReversesExpenseId,
    string? ReversalReason);

/// <summary><c>GET /expenses</c> response: a keyset page plus the net total of the page's amounts.</summary>
public sealed record ExpensePage(IReadOnlyList<ExpenseItem> Items, long NetTotalMinor, string? NextCursor);

/// <summary><c>POST /expenses</c> response (201).</summary>
public sealed record ExpenseCreated(string Id, string Category, long AmountMinor, string Currency, string ExpenseDate);

/// <summary><c>POST /expenses/{id}/void</c> response (201): the reversing row.</summary>
public sealed record ExpenseReversed(string Id, string ReversesExpenseId, long AmountMinor, string ReversalReason);

/// <summary>Keyset position, serialized into the signed cursor exactly as the BFF does.</summary>
public sealed record ExpenseCursor(string ExpenseDate, string CreatedAt, string Id);
