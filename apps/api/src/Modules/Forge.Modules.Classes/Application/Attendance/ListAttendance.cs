using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Classes.Application.Attendance;

/// <summary><c>GET /attendance</c> (desk): check-ins newest first, filtered by gym day range, source, member and member text.</summary>
public sealed class ListAttendance(
    ICurrentSession currentSession, IBranchDirectory branches, IKeysetCursorCodec cursors, IAttendanceStore store, IClock clock)
{
    public async Task<AttendancePage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "source", "memberId", "q", "cursor", "limit");
        var session = currentSession.Require();
        var fromDay = Input.QueryDay(query.Get("from"), "from");
        var toDay = Input.QueryDay(query.Get("to"), "to");
        var source = NullIfEmpty(query.Get("source"));
        var memberId = NullIfEmpty(query.Get("memberId"));
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("attendance", fromDay, toDay, source, memberId, pattern);
        var after = cursors.Decode<AttendanceCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(new AttendanceFilter(session.BranchId, fromDay, toDay, source, memberId, pattern), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new AttendanceCursor(row.CheckedInAt, row.Id));
        // Who is in the gym now comes with the first page; "load more" does not repeat it.
        return new AttendancePage(page.Items, page.NextCursor, after is null ? await OccupancyAsync(cancellationToken).ConfigureAwait(false) : null);
    }

    private async Task<Occupancy> OccupancyAsync(CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var (checkedIn, inside) = await store.OccupancyCountsAsync(branch.Id, today, cancellationToken).ConfigureAwait(false);
        return new Occupancy(today, checkedIn, inside, await store.PresentAsync(branch.Id, today, cancellationToken).ConfigureAwait(false));
    }

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}
