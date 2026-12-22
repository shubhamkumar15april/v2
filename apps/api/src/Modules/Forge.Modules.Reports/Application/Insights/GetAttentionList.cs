using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Reports.Application.Insights;

/// <summary><c>GET /insights/attention-list</c> (management): overdue maintenance, open incidents, due lead follow-ups.</summary>
public sealed class GetAttentionList(IBranchDirectory branches, IInsightsStore store, IClock clock)
{
    public async Task<AttentionList> ExecuteAsync(CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        return await store.AttentionAsync(branch.Id, today, cancellationToken).ConfigureAwait(false);
    }
}
