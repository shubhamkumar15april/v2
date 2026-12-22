using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Reports.Application.Insights;

/// <summary><c>GET /insights/summary?period=7d|30d|90d|ytd</c> (management).</summary>
public sealed class GetInsightsSummary(IBranchDirectory branches, IInsightsStore store, IClock clock)
{
    public async Task<InsightsSummary> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("period");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var requested = query.Get("period");
        var period = Input.Choice(
            JsonSerializer.SerializeToElement(string.IsNullOrEmpty(requested) ? "30d" : requested), "period", InsightsPeriod.All);
        var toDay = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var fromDay = InsightsPeriod.FromDay(period, toDay, branch.FinancialYearStartMonth);

        var cash = await store.CashAsync(branch.Id, fromDay, toDay, branch.TimeZone, cancellationToken).ConfigureAwait(false);
        var attendance = await store.AttendanceAsync(branch.Id, fromDay, toDay, cancellationToken).ConfigureAwait(false);
        var expenses = await store.ExpensesAsync(branch.Id, fromDay, toDay, cancellationToken).ConfigureAwait(false);
        return new InsightsSummary(
            period,
            fromDay,
            toDay,
            branch.Currency,
            cash.GrossPaymentsMinor,
            cash.RefundsMinor,
            cash.GrossPaymentsMinor - cash.RefundsMinor,
            expenses,
            attendance.Sum(point => point.Count),
            attendance,
            "payments, refunds, expenses, attendance",
            "As recorded in Forge; excludes external bank reconciliation.");
    }
}
