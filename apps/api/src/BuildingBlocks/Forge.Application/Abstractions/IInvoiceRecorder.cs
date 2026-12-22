using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>One invoice line as <c>recordInvoice()</c> receives it.</summary>
public sealed record InvoiceLineInput(string Description, int Quantity, long UnitPriceMinor, string? PlanVersionId);

/// <summary>The invoice summary returned to callers (enrollment and renewal bodies).</summary>
public sealed record RecordedInvoice(string Id, string Number, long TotalMinor, string Currency, string Status);

/// <summary>
/// Public contract of the Billing module: <c>recordInvoice()</c> in billing.ts. Allocates the financial-year number
/// (<c>INV-{fy}-{n:000000}</c>), writes the open invoice and its lines in the ambient transaction.
/// </summary>
public interface IInvoiceRecorder
{
    Task<RecordedInvoice> RecordAsync(
        BranchInfo branch,
        string memberId,
        LocalDate today,
        LocalDate dueDate,
        IReadOnlyList<InvoiceLineInput> lines,
        string? membershipId,
        string currency,
        CancellationToken cancellationToken);
}
