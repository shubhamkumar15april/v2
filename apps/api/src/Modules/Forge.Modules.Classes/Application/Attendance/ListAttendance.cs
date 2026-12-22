using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Classes.Application.Attendance;

/// <summary><c>GET /attendance</c> (desk): check-ins newest first, filtered by gym day range, source, member and member text.</summary>
public sealed class ListAttendance(ICurrentSession currentSession, IKeysetCursorCodec cursors, IAttendanceStore store)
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
        return new AttendancePage(page.Items, page.NextCursor);
    }

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}
