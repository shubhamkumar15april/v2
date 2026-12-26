using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Classes.Application.Attendance;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Classes.Infrastructure;

/// <summary>The attendance list SQL from classes.ts, and check-out and occupancy from frontdesk.ts.</summary>
internal sealed class AttendanceStore(ISqlExecutor sql) : IAttendanceStore
{
    private const string ListSql = """
        SELECT a.id,a.member_id AS "memberId",m.member_code AS "memberCode",
          m.first_name||' '||m.last_name AS "memberName",
          a.checked_in_at AS "checkedInAt",a.gym_day AS "gymDay",a.source,a.override_reason AS "overrideReason"
        FROM forge.attendance a
        LEFT JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
        WHERE a.branch_id=$1 AND ($2::date IS NULL OR a.gym_day >= $2::date)
          AND ($3::date IS NULL OR a.gym_day <= $3::date) AND ($4::text IS NULL OR a.source=$4)
          AND ($5::text IS NULL OR a.member_id=$5)
          AND ($6::text IS NULL OR coalesce(m.search_text,'') ILIKE $6)
          AND ($7::timestamptz IS NULL OR (a.checked_in_at, a.id) < ($7::timestamptz, $8::text))
        ORDER BY a.checked_in_at DESC,a.id DESC LIMIT $9
        """;

    // No row lock: forge_runtime cannot UPDATE attendance (append-only), and a lock needs that right. The primary key of
    // attendance_checkouts keeps a second check-out from being recorded.
    private const string CheckInSql = "SELECT id,member_id,checked_in_at FROM forge.attendance WHERE id=$1 AND branch_id=$2";

    private const string CheckOutSql = """
        INSERT INTO forge.attendance_checkouts (attendance_id,branch_id,checked_out_at,recorded_by)
        VALUES ($1,$2,$3,$4) ON CONFLICT (attendance_id) DO NOTHING
        """;

    private const string OccupancySql = """
        SELECT count(*)::int AS "checkedIn",
          count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM forge.attendance_checkouts c WHERE c.attendance_id=a.id))::int AS inside
        FROM forge.attendance a WHERE a.branch_id=$1 AND a.gym_day=$2
        """;

    private const string PresentSql = """
        SELECT a.id AS "attendanceId",a.member_id AS "memberId",m.member_code AS "memberCode",
          trim(m.first_name||' '||m.last_name) AS "memberName",a.checked_in_at AS "checkedInAt"
        FROM forge.attendance a JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
        WHERE a.branch_id=$1 AND a.gym_day=$2
          AND NOT EXISTS (SELECT 1 FROM forge.attendance_checkouts c WHERE c.attendance_id=a.id)
        ORDER BY a.checked_in_at DESC,a.id LIMIT 200
        """;

    public async Task<List<AttendanceItem>> ListAsync(AttendanceFilter filter, AttendanceCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        var rows = await sql.QueryAsync(
                ListSql,
                [
                    filter.BranchId, filter.FromDay, filter.ToDay, filter.Source, filter.MemberId, filter.Pattern,
                    after is null ? null : JsTimestamp.Parse(after.CheckedInAt), after?.Id, take,
                ],
                row => new AttendanceItem(
                    row.GetString(0), row.GetString(1), NullableString(row, 2), NullableString(row, 3), JsTimestamp.Format(row.GetFieldValue<Instant>(4)),
                    LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(5)), row.GetString(6), NullableString(row, 7)),
                cancellationToken)
            .ConfigureAwait(false);
        return [.. rows];
    }

    public Task<CheckInRow?> CheckInAsync(string branchId, string attendanceId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            CheckInSql,
            [attendanceId, branchId],
            row => (CheckInRow?)new CheckInRow(row.GetString(0), row.GetString(1), row.GetFieldValue<Instant>(2)),
            cancellationToken);

    public async Task<bool> RecordCheckOutAsync(string branchId, string attendanceId, Instant checkedOutAt, string recordedBy, CancellationToken cancellationToken) =>
        await sql.ExecuteAsync(CheckOutSql, [attendanceId, branchId, checkedOutAt, recordedBy], cancellationToken).ConfigureAwait(false) == 1;

    public Task<(int CheckedIn, int Inside)> OccupancyCountsAsync(string branchId, string gymDay, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(OccupancySql, [branchId, gymDay], row => (row.GetInt32(0), row.GetInt32(1)), cancellationToken);

    public Task<IReadOnlyList<Occupant>> PresentAsync(string branchId, string gymDay, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            PresentSql,
            [branchId, gymDay],
            row => new Occupant(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), JsTimestamp.Format(row.GetFieldValue<Instant>(4))),
            cancellationToken);

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
