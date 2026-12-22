using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Classes.Application.Attendance;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Classes.Infrastructure;

/// <summary>The attendance list SQL from classes.ts.</summary>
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

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
