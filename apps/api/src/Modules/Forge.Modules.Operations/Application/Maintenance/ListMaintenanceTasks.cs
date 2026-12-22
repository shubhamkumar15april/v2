using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary><c>GET /maintenance</c> (owner, manager, trainer): by due date, up to 200, with an overdue flag.</summary>
public sealed class ListMaintenanceTasks(IBranchDirectory branches, IMaintenanceStore store, IClock clock)
{
    public async Task<MaintenanceTaskPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var items = await store.ListAsync(branch.Id, today, Input.Limit(query.Get("limit"), 100, 200), cancellationToken).ConfigureAwait(false);
        return new MaintenanceTaskPage(items, null);
    }
}
