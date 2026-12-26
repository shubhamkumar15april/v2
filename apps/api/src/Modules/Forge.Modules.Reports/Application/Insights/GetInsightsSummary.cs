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

        // ADR 0009: from the daily rollups when they are on; any failure falls back to the ledgers.
        var rollup = analytics.InsightsEnabled
            ? await analytics.DailyTotalsAsync(currentSession.Require(), fromDay, toDay, cancellationToken).ConfigureAwait(false)
            : null;
        var cash = rollup?.Cash
            ?? await store.CashAsync(branch.Id, fromDay, toDay, branch.TimeZone, cancellationToken).ConfigureAwait(false);
        var attendance = rollup?.AttendanceSeries
            ?? await store.AttendanceAsync(branch.Id, fromDay, toDay, cancellationToken).ConfigureAwait(false);
        var expenses = rollup?.NetExpensesMinor
            ?? await store.ExpensesAsync(branch.Id, fromDay, toDay, cancellationToken).ConfigureAwait(false);
        // Always live: it is about today, not about the period.
        var attention = await store.AttentionAsync(branch.Id, toDay, cancellationToken).ConfigureAwait(false);
        return new InsightsSummary(
            period,
            fromDay,
            toDay,
            branch.Currency,
            cash.GrossPaymentsMinor,
            cash.RefundsMinor,
            cash.GrossPaymentsMinor - cash.RefundsMinor,
            expenses,
            rollup?.CheckInsCount ?? attendance.Sum(point => point.Count),
            attendance,
            "payments, refunds, expenses, attendance",
            "As recorded in Forge; excludes external bank reconciliation."
                + (rollup is null ? string.Empty : $" From analytics rollups refreshed at {rollup.RolledUpAt}."),
            attention);
    }
}
