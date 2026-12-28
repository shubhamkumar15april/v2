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
            WITH invoice AS (INSERT INTO forge.invoices (id,branch_id,member_id,membership_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at,
              billed_to_name,issued_by_name,issued_by_address)
            VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,'open',$8,$9,1,$10,$11,
              (SELECT first_name||' '||last_name FROM forge.members WHERE id=$3 AND branch_id=$2),
              (SELECT name FROM forge.branches WHERE id=$2),(SELECT address FROM forge.branches WHERE id=$2)))
            INSERT INTO forge.invoice_lines (id,invoice_id,description,quantity,unit_price_minor,amount_minor,plan_version_id)
            SELECT item.id,$1,item.description,item.quantity,item.price,item.amount,item.version
            FROM unnest($12::text[],$13::text[],$14::int[],$15::bigint[],$16::bigint[],$17::text[])
              item(id,description,quantity,price,amount,version)
            """,
            [
                invoice.Id, invoice.BranchId, invoice.MemberId, invoice.MembershipId, invoice.Number, Day(invoice.IssueDate), Day(invoice.DueDate),
                invoice.TotalMinor, invoice.Currency, invoice.CreatedBy, clock.GetCurrentInstant(),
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
