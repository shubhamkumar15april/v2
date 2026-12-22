using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>GET /classes</c> (any signed-in role): the schedule in start order with booked and waitlisted counts. Trainers see
/// their own classes; members see meeting links only for classes they are booked on.
/// </summary>
public sealed class ListClasses(ICurrentSession currentSession, IBranchDirectory branches, IKeysetCursorCodec cursors, IClassStore store)
{
    public async Task<ClassPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var session = currentSession.Require();
        query.Allow("from", "to", "trainerId", "cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var fromDay = Input.QueryDay(query.Get("from"), "from");
        var toDay = Input.QueryDay(query.Get("to"), "to");
        var trainerFilter = string.IsNullOrEmpty(query.Get("trainerId")) ? null : query.Get("trainerId");
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("classes", session.Role, session.TrainerId, session.MemberId, fromDay, toDay, trainerFilter);
        var after = cursors.Decode<ClassCursor>(query.Get("cursor"), filterKey);

        var filter = new ClassFilter(
            session.BranchId, session.Role == Roles.Trainer, session.TrainerId, trainerFilter, fromDay, toDay, session.Role == Roles.Member,
            session.MemberId, branch.TimeZone);
        var rows = await store.ListAsync(filter, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new ClassCursor(row.StartsAt, row.Id));
        return new ClassPage(page.Items, page.NextCursor);
    }
}
