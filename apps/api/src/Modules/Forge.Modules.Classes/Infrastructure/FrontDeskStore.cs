using Forge.Application.Abstractions;
using Forge.Modules.Classes.Application.FrontDesk;
using NodaTime;

namespace Forge.Modules.Classes.Infrastructure;

/// <summary>SQL from <c>checkIn()</c> and <c>createBooking()</c> in classes.ts, with explicit parameter casts.</summary>
internal sealed class FrontDeskStore(ISqlExecutor sql) : IFrontDeskStore
{
    private const string TotalsSql = """
        SELECT (SELECT checked_in_at FROM forge.attendance WHERE branch_id=$1 AND member_id=$2
            AND checked_in_at >= $3::timestamptz - make_interval(mins=>coalesce(
              (SELECT (value->>'duplicateCheckInMinutes')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),60))
            ORDER BY checked_in_at DESC LIMIT 1) AS duplicate,
          coalesce((SELECT sum(i.total_minor - coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))
            FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status IN ('open','partially_paid')),0)::float8 AS amount
        """;

    private const string InsertAttendanceSql = """
        INSERT INTO forge.attendance (id,branch_id,member_id,gym_day,checked_in_at,source,override_reason,recorded_by,created_at)
        VALUES ($1,$2,$3,$4::date,$5::timestamptz,$6,$7,$8,$5::timestamptz)
        """;

    private const string PoliciesSql = "SELECT value::text AS value FROM forge.settings WHERE branch_id=$1 AND key='policies'";

    private const string OpenBookingSql = """
        SELECT id,class_id AS "classId",member_id AS "memberId",status,waitlist_seq AS "waitlistPosition"
        FROM forge.bookings WHERE branch_id=$1 AND class_id=$2 AND member_id=$3
          AND status IN ('booked','waitlisted','attended','no_show')
        """;

    private const string CoveredSql = """
        SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status IN ('active','scheduled')
          AND start_date<=$3::date AND end_date>=$3::date AND (cancel_effective_date IS NULL OR cancel_effective_date>$3::date)
        """;

    private const string CountsSql = $"""
        SELECT count(*) FILTER (WHERE status IN {ClassStore.SeatStatuses})::int AS booked,coalesce(max(waitlist_seq),0)::int AS sequence
        FROM forge.bookings WHERE class_id=$1 AND branch_id=$2
        """;

    private const string InsertBookingSql = """
        INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,waitlist_seq,late_cancel,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6::int,false,$7,$8::timestamptz)
        """;

    public async Task<CheckInTotals> CheckInTotalsAsync(string branchId, string memberId, Instant now, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            TotalsSql,
            [branchId, memberId, now],
            row => new CheckInTotals(row.IsDBNull(0) ? null : row.GetFieldValue<Instant>(0), (long)row.GetDouble(1)),
            cancellationToken).ConfigureAwait(false))!;

    public Task InsertAttendanceAsync(
        string id, string branchId, string memberId, string gymDay, Instant checkedInAt, string source, string? overrideReason, string recordedBy,
        CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertAttendanceSql, [id, branchId, memberId, gymDay, checkedInAt, source, overrideReason, recordedBy], cancellationToken);

    public Task<string?> PoliciesAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(PoliciesSql, [branchId], row => row.GetString(0), cancellationToken);

    public Task<BookingCreated?> OpenBookingAsync(string branchId, string classId, string memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            OpenBookingSql,
            [branchId, classId, memberId],
            row => new BookingCreated(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.IsDBNull(4) ? null : row.GetInt32(4)),
            cancellationToken);

    public async Task<bool> CoveredAsync(string branchId, string memberId, string classDay, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(CoveredSql, [branchId, memberId, classDay], _ => true, cancellationToken).ConfigureAwait(false);

    public async Task<bool> SuspendedAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.member_suspensions WHERE branch_id=$1::text AND member_id=$2::text AND lifted_at IS NULL",
            [branchId, memberId],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public async Task<(int Booked, int Sequence)> BookingCountsAsync(string classId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(CountsSql, [classId, branchId], row => (row.GetInt32(0), row.GetInt32(1)), cancellationToken).ConfigureAwait(false);

    public Task InsertBookingAsync(
        string id, string branchId, string classId, string memberId, string status, int? waitlistSeq, string createdBy, Instant createdAt,
        CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertBookingSql, [id, branchId, classId, memberId, status, waitlistSeq, createdBy, createdAt], cancellationToken);
}
