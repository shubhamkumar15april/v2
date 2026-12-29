namespace Forge.Application.Rules;

/// <summary>
/// What is still to be paid: the one place that says so, as SQL. The dashboard, alerts, reports, invoices, check-in, the
/// member's page and portal, online payments and the overdue reminders all use it, so they show the same amounts.
/// In the web app: services/balance-rules.ts (keep the two alike).
/// </summary>
public static class BalanceRules
{
    /// <summary>What payments have put toward an invoice, refunds and reallocations taken off.</summary>
    /// <param name="invoice">An alias of <c>forge.invoices</c>.</param>
    public static string AllocatedSql(string invoice = "i") =>
        $"coalesce((SELECT sum(al.amount_minor) FROM forge.payment_allocations al WHERE al.invoice_id={invoice}.id),0)";

    /// <summary>What is left to pay of an invoice that is not void.</summary>
    public static string OutstandingSql(string invoice = "i") => $"({invoice}.total_minor-{AllocatedSql(invoice)})";

    /// <summary>The invoice still has money to come: neither paid nor void.</summary>
    /// <param name="allocated">The SQL of what was put toward it, when the query already has it.</param>
    /// <param name="invoice">An alias of <c>forge.invoices</c>.</param>
    public static string UnpaidSql(string? allocated = null, string invoice = "i") =>
        $"{invoice}.status IN ('open','partially_paid') AND {invoice}.total_minor>{allocated ?? AllocatedSql(invoice)}";

    /// <summary>Unpaid and past its due date; the due date itself is still in time.</summary>
    public static string OverdueSql(string today, string? allocated = null, string invoice = "i") =>
        $"{UnpaidSql(allocated, invoice)} AND {invoice}.due_date<{today}";

    /// <summary>Everything one member still has to pay. Both parameters are SQL.</summary>
    public static string MemberOutstandingSql(string branch, string member) => $"""
        coalesce((SELECT sum({OutstandingSql("ow")}) FROM forge.invoices ow
            WHERE ow.branch_id={branch} AND ow.member_id={member} AND ow.status IN ('open','partially_paid')),0)
        """;

    /// <summary>What a member paid that no invoice has used and nobody has refunded. Both parameters are SQL.</summary>
    public static string MemberCreditSql(string branch, string member) => $"""
        ((SELECT coalesce(sum(cp.amount_minor),0) FROM forge.payments cp WHERE cp.branch_id={branch} AND cp.member_id={member})
            -(SELECT coalesce(sum(al.amount_minor),0) FROM forge.payment_allocations al JOIN forge.payments cp ON cp.id=al.payment_id
              WHERE cp.branch_id={branch} AND cp.member_id={member})
            -(SELECT coalesce(sum(rf.amount_minor),0) FROM forge.refunds rf JOIN forge.payments cp ON cp.id=rf.payment_id
              WHERE cp.branch_id={branch} AND cp.member_id={member}))
        """;
}
