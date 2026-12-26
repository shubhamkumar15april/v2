using Forge.Modules.Reports.Application.Insights;
using Forge.SharedKernel.Identity;

namespace Forge.Modules.Reports.Application.Analytics;

/// <summary>
/// Reports made by the internal Python service from the daily rollups (ADR 0009). It holds no names and no single
/// payments. Any failure (not set up, down, slow, an old or missing rollup, an unexpected answer) is null, never an error,
/// and the caller reads the ledgers instead.
/// </summary>
public interface IAnalyticsReports
{
    /// <summary>
    /// Insights and Accounts by month take their figures from the rollups: <c>Forge:Analytics:Insights</c> is <c>on</c>
    /// and the service's address and token are set.
    /// </summary>
    bool InsightsEnabled { get; }

    /// <summary>Period totals for the session's branch.</summary>
    Task<RollupTotals?> DailyTotalsAsync(AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken);

    /// <summary>Money per month for the session's branch. An answer also shows that the workbook can be made now.</summary>
    Task<RollupMonths?> MonthlyAccountsAsync(AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken);

    /// <summary>The Excel workbook of Accounts by month. There is no ledger version of it.</summary>
    Task<byte[]?> WorkbookAsync(AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken);
}

/// <summary>Cash, expenses and check-ins of a period, and when the rollups behind them were made.</summary>
public sealed record RollupTotals(
    CashTotals Cash, long NetExpensesMinor, int CheckInsCount, IReadOnlyList<AttendancePoint> AttendanceSeries, string RolledUpAt);

/// <summary>One month's total of one kind (payment, refund or expense); payments are split by method.</summary>
public sealed record MonthlyAccountFact(string Month, string Kind, string? Method, long Amount);

/// <summary>The months of a window as facts, and when the rollups behind them were made.</summary>
public sealed record RollupMonths(IReadOnlyList<MonthlyAccountFact> Facts, string RolledUpAt);
