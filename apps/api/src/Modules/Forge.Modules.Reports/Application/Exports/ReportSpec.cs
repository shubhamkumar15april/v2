using Forge.SharedKernel.Common;

namespace Forge.Modules.Reports.Application.Exports;

/// <summary>
/// The shape of one report (reports.ts <c>config</c>): row keys, CSV columns, file name, JSON array name, the totals a
/// JSON response adds, and fields CSV includes but JSON leaves out.
/// </summary>
public sealed record ReportSpec(
    IReadOnlyList<string> Keys,
    IReadOnlyList<(string Title, string Key)> CsvColumns,
    Func<ReportQuery, string> FileName,
    string ArrayName = "rows",
    IReadOnlyList<(string Name, string Key)>? Totals = null,
    IReadOnlyList<string>? JsonOmits = null)
{
    public static readonly IReadOnlyDictionary<string, ReportSpec> All = new Dictionary<string, ReportSpec>(StringComparer.Ordinal)
    {
        ["cash_summary"] = new(
            ["kind", "id", "amountMinor", "currency", "method", "timestamp"],
            [("type", "kind"), ("id", "id"), ("amount_minor", "amountMinor"), ("currency", "currency"), ("method_or_reason", "method"), ("timestamp", "timestamp")],
            q => $"forge-cash-summary-{q.From}.csv",
            JsonOmits: ["currency"]),
        ["outstanding_balances"] = new(
            ["id", "number", "memberId", "dueDate", "totalMinor", "outstandingMinor", "currency"],
            [("invoice_number", "number"), ("member_id", "memberId"), ("due_date", "dueDate"), ("total_minor", "totalMinor"), ("outstanding_minor", "outstandingMinor"), ("currency", "currency")],
            _ => "forge-outstanding-balances.csv",
            Totals: [("totalOutstandingMinor", "outstandingMinor")]),
        ["lead_funnel"] = new(
            ["stage", "count"],
            [("stage", "stage"), ("count", "count")],
            q => $"forge-lead-funnel-{q.From}-to-{q.To}.csv",
            ArrayName: "stages"),
        ["membership_status"] = new(
            ["id", "memberCode", "name", "accessStatus"],
            [("member_code", "memberCode"), ("member_name", "name"), ("access_status", "accessStatus")],
            q => $"forge-membership-status-{q.Today}.csv"),
        ["renewals"] = new(
            ["membershipId", "memberId", "memberCode", "memberName", "endDate", "status"],
            [("member_code", "memberCode"), ("member_name", "memberName"), ("end_date", "endDate"), ("status", "status")],
            q => $"forge-renewals-{q.Today}.csv"),
        ["attendance"] = new(
            ["id", "memberCode", "memberName", "gymDay", "source", "checkedInAt"],
            [("member_code", "memberCode"), ("member_name", "memberName"), ("gym_day", "gymDay"), ("source", "source"), ("checked_in_at", "checkedInAt")],
            q => $"forge-attendance-{q.From}-to-{q.To}.csv"),
        ["class_bookings"] = new(
            ["id", "className", "startsAt", "memberCode", "memberName", "status"],
            [("class_name", "className"), ("starts_at", "startsAt"), ("member_code", "memberCode"), ("member_name", "memberName"), ("status", "status")],
            q => $"forge-class-bookings-{q.From}-to-{q.To}.csv"),
        ["expenses"] = new(
            ["id", "category", "amountMinor", "currency", "expenseDate", "supplier", "reference", "reversesExpenseId", "reversalReason"],
            [("id", "id"), ("category", "category"), ("amount_minor", "amountMinor"), ("currency", "currency"), ("expense_date", "expenseDate"), ("supplier", "supplier"), ("reference", "reference"), ("reverses_expense_id", "reversesExpenseId"), ("reversal_reason", "reversalReason")],
            q => $"forge-expenses-{q.From}-to-{q.To}.csv",
            Totals: [("netExpensesMinor", "amountMinor")]),
        // The account reports (account-reports.ts). CSV amounts are in major units (rupees); JSON keeps minor units.
        ["monthly_accounts"] = new(
            ["month", "cashMinor", "upiMinor", "cardMinor", "bankTransferMinor", "onlineMinor", "otherMinor", "receivedMinor", "refundsMinor", "expensesMinor", "balanceMinor"],
            [("month", "month"), ("cash", "cashMinor"), ("upi", "upiMinor"), ("card", "cardMinor"), ("bank_transfer", "bankTransferMinor"), ("online", "onlineMinor"), ("other", "otherMinor"), ("received", "receivedMinor"), ("refunds", "refundsMinor"), ("expenses", "expensesMinor"), ("balance", "balanceMinor")],
            q => $"forge-accounts-by-month-{q.From}-to-{q.To}.csv",
            Totals: [("totalReceivedMinor", "receivedMinor"), ("totalRefundsMinor", "refundsMinor"), ("totalExpensesMinor", "expensesMinor"), ("totalBalanceMinor", "balanceMinor")]),
        ["day_book"] = new(
            ["date", "type", "detail", "invoice", "reference", "party", "note", "moneyInMinor", "moneyOutMinor", "id"],
            [("date", "date"), ("type", "type"), ("detail", "detail"), ("invoice", "invoice"), ("reference", "reference"), ("party", "party"), ("note", "note"), ("money_in", "moneyInMinor"), ("money_out", "moneyOutMinor"), ("forge_id", "id")],
            q => $"forge-day-book-{q.From}-to-{q.To}.csv",
            Totals: [("totalMoneyInMinor", "moneyInMinor"), ("totalMoneyOutMinor", "moneyOutMinor")]),
    };

    /// <summary>The fields every JSON response carries besides the rows (reports.ts <c>extra</c>).</summary>
    public static Dictionary<string, object?> Extra(ReportQuery query)
    {
        ArgumentNullException.ThrowIfNull(query);
        var b = query.Branch;
        var extra = new Dictionary<string, object?>(StringComparer.Ordinal) { ["report"] = query.Name };
        switch (query.Name)
        {
            case "cash_summary" or "monthly_accounts" or "day_book":
                (extra["timeZone"], extra["from"], extra["to"], extra["currency"]) = (b.TimeZone, query.From, query.To, b.Currency);
                break;
            case "outstanding_balances" or "expenses":
                (extra["timeZone"], extra["currency"]) = (b.TimeZone, b.Currency);
                break;
            case "membership_status":
                (extra["timeZone"], extra["asOf"]) = (b.TimeZone, query.Today);
                break;
            case "renewals":
                extra["timeZone"] = b.TimeZone;
                break;
            case "attendance" or "class_bookings":
                (extra["timeZone"], extra["from"], extra["to"]) = (b.TimeZone, query.From, query.To);
                break;
        }

        return extra;
    }
}
