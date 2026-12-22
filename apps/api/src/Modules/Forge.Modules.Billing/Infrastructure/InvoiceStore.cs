using Forge.Application.Abstractions;
using Forge.Modules.Billing.Application.Invoices;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Billing.Infrastructure;

internal sealed class InvoiceStore(ISqlExecutor sql, IClock clock) : IInvoiceStore
{
    public async Task<int> NextNumberAsync(string branchId, int financialYear, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            INSERT INTO forge.invoice_sequences (branch_id,financial_year,last_number) VALUES ($1,$2,1)
            ON CONFLICT (branch_id,financial_year) DO UPDATE SET last_number=invoice_sequences.last_number+1 RETURNING last_number
            """,
            [branchId, financialYear],
            row => row.GetInt32(0),
            cancellationToken).ConfigureAwait(false);

    public async Task InsertAsync(NewInvoice invoice, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(invoice);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,membership_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,'open',$8,$9,1,$10,$11)
            """,
            [invoice.Id, invoice.BranchId, invoice.MemberId, invoice.MembershipId, invoice.Number, Day(invoice.IssueDate), Day(invoice.DueDate),
                invoice.TotalMinor, invoice.Currency, invoice.CreatedBy, clock.GetCurrentInstant()],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.invoice_lines (id,invoice_id,description,quantity,unit_price_minor,amount_minor,plan_version_id)
            SELECT item.id,$1,item.description,item.quantity,item.price,item.amount,item.version
            FROM unnest($2::text[],$3::text[],$4::int[],$5::bigint[],$6::bigint[],$7::text[])
              item(id,description,quantity,price,amount,version)
            """,
            [
                invoice.Id,
                invoice.Lines.Select(l => l.Id).ToArray(),
                invoice.Lines.Select(l => l.Description).ToArray(),
                invoice.Lines.Select(l => l.Quantity).ToArray(),
                invoice.Lines.Select(l => l.UnitPriceMinor).ToArray(),
                invoice.Lines.Select(l => l.AmountMinor).ToArray(),
                invoice.Lines.Select(l => l.PlanVersionId).ToArray(),
            ],
            cancellationToken).ConfigureAwait(false);
    }

    private static string Day(LocalDate day) => LocalDatePattern.Iso.Format(day);
}
