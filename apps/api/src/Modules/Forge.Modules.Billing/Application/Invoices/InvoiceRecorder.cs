using System.Numerics;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Invoices;

/// <summary>An invoice line with its computed amount, ready to store.</summary>
public sealed record InvoiceLineRow(string Id, string Description, int Quantity, long UnitPriceMinor, long AmountMinor, string? PlanVersionId);

/// <summary>A new open invoice.</summary>
public sealed record NewInvoice(
    string Id, string BranchId, string MemberId, string? MembershipId, string Number, LocalDate IssueDate, LocalDate DueDate,
    long TotalMinor, string Currency, string CreatedBy, IReadOnlyList<InvoiceLineRow> Lines);

/// <summary>Invoice persistence (billing.ts SQL).</summary>
public interface IInvoiceStore
{
    /// <summary>Next number in the branch's financial-year sequence (upsert on <c>invoice_sequences</c>).</summary>
    Task<int> NextNumberAsync(string branchId, int financialYear, CancellationToken cancellationToken);

    Task InsertAsync(NewInvoice invoice, CancellationToken cancellationToken);
}

/// <summary>
/// <c>recordInvoice()</c>: totals the lines exactly (rejecting totals beyond JavaScript's safe-integer range),
/// numbers the invoice <c>INV-{fy}-{n:000000}</c> in the branch's financial year, and stores it open.
/// </summary>
public sealed class InvoiceRecorder(IInvoiceStore store, ICurrentSession currentSession) : IInvoiceRecorder
{
    private const long MaxSafeInteger = 9_007_199_254_740_991;

    public async Task<RecordedInvoice> RecordAsync(
        BranchInfo branch,
        string memberId,
        LocalDate today,
        LocalDate dueDate,
        IReadOnlyList<InvoiceLineInput> lines,
        string? membershipId,
        string currency,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(branch);
        ArgumentNullException.ThrowIfNull(lines);
        var actor = currentSession.Require();
        var amounts = lines.Select(line => new BigInteger(line.Quantity) * line.UnitPriceMinor).ToList();
        var total = amounts.Aggregate(BigInteger.Zero, (sum, amount) => sum + amount);
        if (total > MaxSafeInteger)
        {
            throw Problem.Invalid("Invoice total exceeds the supported monetary range.");
        }

        var financialYear = today.Year - (today.Month < branch.FinancialYearStartMonth ? 1 : 0);
        var sequence = await store.NextNumberAsync(branch.Id, financialYear, cancellationToken).ConfigureAwait(false);
        var invoice = new NewInvoice(
            ForgeId.New("inv"),
            branch.Id,
            memberId,
            membershipId,
            $"INV-{financialYear}-{sequence:000000}",
            today,
            dueDate,
            (long)total,
            currency,
            actor.UserId,
            lines.Select((line, i) => new InvoiceLineRow(ForgeId.New("il"), line.Description, line.Quantity, line.UnitPriceMinor, (long)amounts[i], line.PlanVersionId)).ToList());
        await store.InsertAsync(invoice, cancellationToken).ConfigureAwait(false);
        return new RecordedInvoice(invoice.Id, invoice.Number, invoice.TotalMinor, currency, "open");
    }
}
