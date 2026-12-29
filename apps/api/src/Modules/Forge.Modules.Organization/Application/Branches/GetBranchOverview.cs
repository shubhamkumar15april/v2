using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// GET /branches/overview (owners): every branch side by side for a period, and a total for each currency. The one read that crosses branches
/// (docs/architecture/all-branches-view.md): the branch list comes from the database and never from the request, and only
/// counts and sums leave it.
/// </summary>
public sealed class GetBranchOverview(ICurrentSession currentSession, IOrganizationStore store, IRoleAssignments assignments, IClock clock)
{
    private static readonly string[] Periods = ["this-month", "last-month", "last-30-days"];

    public async Task<BranchOverview> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("period");
        var actor = currentSession.Require();
        var asked = query.Get("period");
        var period = string.IsNullOrEmpty(asked) ? Periods[0] : Input.Choice(JsonSerializer.SerializeToElement(asked), "period", Periods);
        var now = clock.GetCurrentInstant();
        var rolledUp = await store.RollupsAsOfAsync(now, cancellationToken).ConfigureAwait(false);
        // Only the branches where the person may compare: being the desk somewhere does not show that branch's money.
        var allowed = actor.Access.Mode.UsesAssignments && actor.Access.OrganizationId is not null
            ? await assignments.BranchesWhereAsync("branches.compare", cancellationToken).ConfigureAwait(false)
            : null;
        var items = await store.BranchOverviewAsync(now, period, actor.BranchId, allowed, rolledUp is not null, cancellationToken).ConfigureAwait(false);
        return new BranchOverview(
            period,
            JsTimestamp.Format(now),
            rolledUp is null ? "live" : "rollup",
            JsTimestamp.Format(rolledUp ?? now),
            items,
            BranchOverviewTotal.Of(items));
    }
}
