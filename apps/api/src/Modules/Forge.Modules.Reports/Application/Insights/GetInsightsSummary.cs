using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Reports.Application.Analytics;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Reports.Application.Insights;

/// <summary><c>GET /insights/summary?period=7d|30d|90d|ytd</c> (management).</summary>
public sealed class GetInsightsSummary(
    ICurrentSession currentSession, IBranchDirectory branches, IInsightsStore store, IAnalyticsReports analytics, IClock clock)
{
    private const string Source = "payments, refunds, expenses, attendance";
    private const string Limitations = "As recorded in Forge; excludes external bank reconciliation.";

    public async Task<InsightsSummary> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("period");
        var session = currentSession.Require();
        var requested = query.Get("period");
        var period = Input.Choice(
            JsonSerializer.SerializeToElement(string.IsNullOrEmpty(requested) ? "30d" : requested), "period", InsightsPeriod.All);
        var toDay = GymCalendar.GymDay(session.BranchTimeZone, clock.GetCurrentInstant());
        // Only this period needs more of the branch than the session has.
        var financialYearStart = period == "ytd"
            ? (await branches.CurrentAsync(cancellationToken).ConfigureAwait(false)).FinancialYearStartMonth
            : 1;
        var fromDay = InsightsPeriod.FromDay(period, toDay, financialYearStart);

        // ADR 0009: from the daily rollups when they are on; any failure falls back to the ledgers.
        var rollup = analytics.InsightsEnabled
            ? await analytics.DailyTotalsAsync(session, fromDay, toDay, cancellationToken).ConfigureAwait(false)
            : null;
        if (rollup is not null)
        {
            var cash = rollup.Cash;
            return new InsightsSummary(
                period,
                fromDay,
                toDay,
                session.BranchCurrency,
                cash.GrossPaymentsMinor,
                cash.RefundsMinor,
                cash.GrossPaymentsMinor - cash.RefundsMinor,
                rollup.NetExpensesMinor,
                rollup.CheckInsCount,
                rollup.AttendanceSeries,
                MoneySeries: null,
                Previous: null,
                Source,
                $"{Limitations} From analytics rollups refreshed at {rollup.RolledUpAt}.",
                // What needs attention is always live: it is about today, not about the period.
                await store.AttentionAsync(session.BranchId, toDay, cancellationToken).ConfigureAwait(false));
        }

        // One statement for the period and the one before it. A financial year is not compared: it would read two years.
        var previousFrom = InsightsPeriod.PreviousFromDay(period, fromDay);
        var live = await store.LiveAsync(
            session.BranchId, previousFrom ?? fromDay, toDay, session.BranchTimeZone, period != "7d", cancellationToken).ConfigureAwait(false);
        var current = live.Days.Where(day => string.CompareOrdinal(day.Day, fromDay) >= 0).ToList();
        var totals = Totals(current, fromDay, toDay);
        return new InsightsSummary(
            period,
            fromDay,
            toDay,
            session.BranchCurrency,
            totals.GrossPaymentsMinor,
            totals.RefundsMinor,
            totals.NetCashCollectedMinor,
            totals.NetExpensesMinor,
            totals.CheckInsCount,
            [.. current.Where(day => day.Visits > 0).Select(day => new AttendancePoint(day.Day, day.Visits))],
            [.. current.Where(day => day.Payments != 0 || day.Refunds != 0).Select(day => new MoneyPoint(day.Day, day.Payments - day.Refunds))],
            previousFrom is null
                ? null
                : Totals(
                    live.Days.Where(day => string.CompareOrdinal(day.Day, fromDay) < 0), previousFrom, GymCalendar.AddDays(fromDay, -1)),
            Source,
            Limitations,
            live.Attention);
    }

    private static InsightsPrevious Totals(IEnumerable<InsightsDay> days, string fromDay, string toDay) =>
        days.Aggregate(new InsightsPrevious(fromDay, toDay, 0, 0, 0, 0, 0), (sum, day) => sum with
        {
            GrossPaymentsMinor = sum.GrossPaymentsMinor + day.Payments,
            RefundsMinor = sum.RefundsMinor + day.Refunds,
            NetCashCollectedMinor = sum.NetCashCollectedMinor + day.Payments - day.Refunds,
            NetExpensesMinor = sum.NetExpensesMinor + day.Expenses,
            CheckInsCount = sum.CheckInsCount + day.Visits,
        });
}
