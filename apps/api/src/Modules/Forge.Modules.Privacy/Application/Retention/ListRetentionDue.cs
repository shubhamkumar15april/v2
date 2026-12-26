using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Privacy.Domain;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

/// <summary><c>GET /retention/due</c> (owners): retention candidates for the branch's gym day, by member code, with signed keyset cursors.</summary>
public sealed class ListRetentionDue(IBranchDirectory branches, IKeysetCursorCodec cursors, IPrivacyStore store, IClock clock)
{
    public async Task<RetentionDuePage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("retention-due");
        var after = cursors.Decode<RetentionDueCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListDueAsync(branch.Id, RetentionPolicy.LastEndCutoff(today), after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new RetentionDueCursor(row.MemberCode, row.MemberId));
        return new RetentionDuePage(page.Items, page.NextCursor);
    }
}
