namespace Forge.Modules.Reports.Application.Insights;

public interface IInsightsStore
{
    /// <summary>Cash between two gym days inclusive, using the branch time zone for day boundaries.</summary>
    Task<CashTotals> CashAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);

    Task<IReadOnlyList<AttendancePoint>> AttendanceAsync(string branchId, string fromDay, string toDay, CancellationToken cancellationToken);

    Task<long> ExpensesAsync(string branchId, string fromDay, string toDay, CancellationToken cancellationToken);

    Task<AttentionList> AttentionAsync(string branchId, string today, CancellationToken cancellationToken);
}
