namespace Forge.Modules.Reports.Application.Insights;

public interface IInsightsStore
{
    /// <summary>
    /// Every day's totals between two gym days inclusive, and what needs attention on the last, in one statement. With
    /// <paramref name="rollups"/>, days that are over come from the daily summaries; the figures are the same.
    /// </summary>
    Task<LiveInsights> LiveAsync(
        string branchId, string fromDay, string toDay, string timeZone, bool rollups, CancellationToken cancellationToken);

    Task<AttentionList> AttentionAsync(string branchId, string today, CancellationToken cancellationToken);
}
