using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Classes.Application.Classes;
using NodaTime;

namespace Forge.Modules.Classes.Infrastructure;

/// <summary>SQL from classes.ts (classes, bookings, waitlist promotion). Date and timestamp parameters carry explicit casts.</summary>
internal sealed class ClassStore(ISqlExecutor sql) : IClassStore
{
    /// <summary>Bookings that hold a seat: marking who came must not free the seat or hide the booking (WF-35).</summary>
    internal const string SeatStatuses = "('booked','attended','no_show')";

    private const string Fields = """
        c.id,c.name,c.trainer_id AS "trainerId",c.starts_at AS "startsAt",c.ends_at AS "endsAt",c.capacity,
          c.status,c.version,c.delivery_mode AS "deliveryMode",c.meeting_url AS "meetingUrl",c.location
        """;

    private const string ListSql = $"""
        SELECT c.id,c.name,c.trainer_id AS "trainerId",c.starts_at AS "startsAt",c.ends_at AS "endsAt",c.capacity,
          c.status,c.version,c.delivery_mode AS "deliveryMode",
          CASE WHEN $7::bool AND NOT EXISTS (
            SELECT 1 FROM forge.bookings bk WHERE bk.branch_id=c.branch_id AND bk.class_id=c.id AND bk.member_id=$8 AND bk.status IN {SeatStatuses}
          ) THEN NULL ELSE c.meeting_url END AS "meetingUrl",
          c.location,
          bookings.booked AS "bookedCount",bookings.waitlisted AS "waitlistCount"
        FROM forge.classes c CROSS JOIN LATERAL (
          SELECT count(*) FILTER(WHERE status IN {SeatStatuses})::int AS booked,
            count(*) FILTER(WHERE status='waitlisted')::int AS waitlisted FROM forge.bookings WHERE class_id=c.id
        ) bookings
        WHERE c.branch_id=$1 AND (NOT $2::bool OR c.trainer_id=$3) AND ($4::text IS NULL OR c.trainer_id=$4)
          AND ($5::date IS NULL OR (c.starts_at AT TIME ZONE $9)::date >= $5::date)
          AND ($6::date IS NULL OR (c.starts_at AT TIME ZONE $9)::date <= $6::date)
          AND ($10::timestamptz IS NULL OR (c.starts_at, c.id) > ($10::timestamptz, $11::text))
        ORDER BY c.starts_at,c.id LIMIT $12
        """;

    private const string InsertSql = """
        INSERT INTO forge.classes (id,branch_id,name,trainer_id,starts_at,ends_at,capacity,delivery_mode,meeting_url,location,status,version,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        """;

    private const string UpdateSql = """
        UPDATE forge.classes SET name=$2,trainer_id=$3,starts_at=$4,ends_at=$5,capacity=$6,
          delivery_mode=$7,meeting_url=$8,location=$9,version=version+1 WHERE id=$1
        """;

    private const string BookingsSql = """
        SELECT b.id,b.branch_id AS "branchId",b.class_id AS "classId",b.member_id AS "memberId",b.status,b.waitlist_seq AS "waitlistSeq",
          b.skip_reason AS "skipReason",b.late_cancel AS "lateCancel",b.created_by AS "createdBy",b.created_at AS "createdAt",b.cancelled_at AS "cancelledAt",
          m.member_code AS "memberCode",CASE WHEN m.id IS NULL THEN NULL ELSE trim(m.first_name||' '||m.last_name) END AS "memberName"
        FROM forge.bookings b LEFT JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
        WHERE b.branch_id=$1 AND b.class_id=$2 AND (NOT $3::bool OR b.member_id=$4)
        ORDER BY coalesce(b.waitlist_seq,0),b.created_at,b.id LIMIT 500
        """;

    private const string WaitlistSql = """
        SELECT b.id,m.status='anonymized' AS anonymized,m.status<>'anonymized' AND EXISTS (
          SELECT 1 FROM forge.memberships s
          LEFT JOIN forge.freezes f ON f.membership_id=s.id AND f.status IN ('scheduled','active')
          WHERE s.member_id=m.id AND s.branch_id=$1 AND s.status IN ('active','scheduled','frozen')
            AND s.start_date<=$3::date AND (s.cancel_effective_date IS NULL OR s.cancel_effective_date>$3::date)
            AND CASE
              WHEN f.status='active' AND f.planned_resume_date <= $4::date
                THEN $3::date <= f.planned_resume_date + f.remaining_days - 1
              WHEN f.status='scheduled' AND f.start_date <= $4::date AND f.planned_resume_date <= $4::date
                THEN $3::date <= s.end_date + (f.planned_resume_date - f.start_date)
              WHEN s.status IN ('active','scheduled') AND (f.start_date IS NULL OR f.start_date > $4::date) THEN $3::date <= s.end_date
              ELSE false
            END
        ) AS eligible
        FROM forge.bookings b JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
        WHERE b.branch_id=$1 AND b.class_id=$2 AND b.status='waitlisted'
        ORDER BY b.waitlist_seq,b.created_at,b.id FOR UPDATE OF b
        """;

    public Task<ClassRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {Fields} FROM forge.classes c WHERE c.id=$1 AND c.branch_id=$2{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [id, branchId],
            row => new ClassRecord(
                row.GetString(0), row.GetString(1), NullableString(row, 2), row.GetFieldValue<Instant>(3), row.GetFieldValue<Instant>(4), row.GetInt32(5),
                row.GetString(6), row.GetInt32(7), row.GetString(8), NullableString(row, 9), NullableString(row, 10)),
            cancellationToken);

    public async Task<List<ClassListItem>> ListAsync(ClassFilter filter, ClassCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        var rows = await sql.QueryAsync(
                ListSql,
                [
                    filter.BranchId, filter.TrainerOnly, filter.TrainerId, filter.TrainerFilter, filter.FromDay, filter.ToDay, filter.MemberView,
                    filter.MemberId, filter.TimeZone, after is null ? null : JsTimestamp.Parse(after.StartsAt), after?.Id, take,
                ],
                row => new ClassListItem(
                    row.GetString(0), row.GetString(1), NullableString(row, 2), JsTimestamp.Format(row.GetFieldValue<Instant>(3)),
                    JsTimestamp.Format(row.GetFieldValue<Instant>(4)), row.GetInt32(5), row.GetString(6), row.GetInt32(7), row.GetString(8),
                    NullableString(row, 9), NullableString(row, 10), row.GetInt32(11), row.GetInt32(12)),
                cancellationToken)
            .ConfigureAwait(false);
        return [.. rows];
    }

    public async Task<bool> TrainerExistsAsync(string trainerId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.trainers WHERE id=$1 AND branch_id=$2", [trainerId, branchId], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public async Task<bool> BookedAboveAsync(string classId, int capacity, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                $"SELECT 1 FROM forge.bookings WHERE class_id=$1 AND status IN {SeatStatuses} HAVING count(*)>$2", [classId, capacity], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public async Task<int> BookedCountAsync(string classId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                $"SELECT count(*)::int FROM forge.bookings WHERE class_id=$1 AND status IN {SeatStatuses}", [classId], row => row.GetInt32(0), cancellationToken)
            .ConfigureAwait(false);

    public async Task<int> MarkAttendanceAsync(
        string classId, string branchId, IReadOnlyDictionary<string, string> marks, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(marks);
        var changed = await sql.QueryAsync(
                $"""
                UPDATE forge.bookings b SET status=mark.status FROM unnest($3::text[],$4::text[]) mark(id,status)
                WHERE b.id=mark.id AND b.class_id=$1 AND b.branch_id=$2 AND b.status IN {SeatStatuses} RETURNING b.id
                """,
                [classId, branchId, marks.Keys.ToArray(), marks.Values.ToArray()],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false);
        return changed.Count;
    }

    public async Task<bool> MemberBookedAsync(string branchId, string classId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                $"SELECT 1 FROM forge.bookings WHERE branch_id=$1 AND class_id=$2 AND member_id=$3 AND status IN {SeatStatuses} LIMIT 1",
                [branchId, classId, memberId],
                _ => true,
                cancellationToken)
            .ConfigureAwait(false);

    public Task InsertAsync(ClassRecord record, string branchId, string createdBy, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        return sql.ExecuteAsync(
            InsertSql,
            [
                record.Id, branchId, record.Name, record.TrainerId, record.StartsAt, record.EndsAt, record.Capacity, record.DeliveryMode,
                record.MeetingUrl, record.Location, record.Status, record.Version, createdBy, createdAt,
            ],
            cancellationToken);
    }

    public Task UpdateAsync(ClassRecord record, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        return sql.ExecuteAsync(
            UpdateSql,
            [record.Id, record.Name, record.TrainerId, record.StartsAt, record.EndsAt, record.Capacity, record.DeliveryMode, record.MeetingUrl, record.Location],
            cancellationToken);
    }

    public async Task<IReadOnlyList<string>> CancelAsync(string classId, string branchId, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
                "UPDATE forge.classes SET status='cancelled',version=version+1 WHERE id=$1 AND status<>'cancelled'", [classId], cancellationToken)
            .ConfigureAwait(false);
        return await sql.QueryAsync(
                """
                UPDATE forge.bookings SET status='cancelled',cancelled_at=now() WHERE class_id=$1 AND branch_id=$2
                  AND status IN ('booked','waitlisted') RETURNING member_id
                """,
                [classId, branchId],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false);
    }

    public Task<IReadOnlyList<BookingItem>> BookingsAsync(string branchId, string classId, bool memberView, string? memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            BookingsSql,
            [branchId, classId, memberView, memberId],
            row => new BookingItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.IsDBNull(5) ? null : row.GetInt32(5),
                NullableString(row, 6), row.GetBoolean(7), row.GetString(8), JsTimestamp.Format(row.GetFieldValue<Instant>(9)),
                row.IsDBNull(10) ? null : JsTimestamp.Format(row.GetFieldValue<Instant>(10)), NullableString(row, 11), NullableString(row, 12)),
            cancellationToken);

    public Task<string?> BookingClassIdAsync(string bookingId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<string?>(
            "SELECT class_id FROM forge.bookings WHERE id=$1 AND branch_id=$2", [bookingId, branchId], row => row.GetString(0), cancellationToken);

    public Task<(string Id, string Status)?> LockBookingAsync(string bookingId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<(string Id, string Status)?>(
            "SELECT id,status FROM forge.bookings WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [bookingId, branchId],
            row => (row.GetString(0), row.GetString(1)),
            cancellationToken);

    public Task CancelBookingAsync(string bookingId, bool lateCancel, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.bookings SET status='cancelled',late_cancel=$2,cancelled_at=now() WHERE id=$1", [bookingId, lateCancel], cancellationToken);

    public Task<IReadOnlyList<WaitlistCandidate>> WaitlistAsync(string branchId, string classId, string classDay, string today, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            WaitlistSql,
            [branchId, classId, classDay, today],
            row => new WaitlistCandidate(row.GetString(0), row.GetBoolean(1), row.GetBoolean(2)),
            cancellationToken);

    public Task PromoteAsync(string bookingId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.bookings SET status='booked',waitlist_seq=NULL WHERE id=$1", [bookingId], cancellationToken);

    public Task SkipAsync(string bookingId, string reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.bookings SET status='skipped',skip_reason=$2 WHERE id=$1", [bookingId, reason], cancellationToken);

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
