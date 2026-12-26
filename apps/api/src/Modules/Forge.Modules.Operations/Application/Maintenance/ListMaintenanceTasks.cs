using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary><c>GET /maintenance</c> (owner, manager, trainer): unfinished tasks first, then by due date, with an overdue flag and signed keyset cursors.</summary>
public sealed class ListMaintenanceTasks(IBranchDirectory branches, IKeysetCursorCodec cursors, IMaintenanceStore store, IClock clock)
{
    public async Task<MaintenanceTaskPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("maintenance");
        var after = cursors.Decode<MaintenanceCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(branch.Id, today, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new MaintenanceCursor(row.Status == "done", row.DueOn, row.Id));
        return new MaintenanceTaskPage(page.Items, page.NextCursor);
    }
}
