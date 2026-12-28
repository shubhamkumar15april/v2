using Forge.Application.Abstractions;
using Forge.Modules.Classes.Application.FrontDesk;
using NodaTime;

namespace Forge.Modules.Classes.Infrastructure;

/// <summary>SQL from <c>checkIn()</c> and <c>createBooking()</c> in classes.ts, with explicit parameter casts.</summary>
internal sealed class FrontDeskStore(ISqlExecutor sql) : IFrontDeskStore
{
    private const string SaveCheckInSql = """
        WITH found AS MATERIALIZED (SELECT
          EXISTS (SELECT 1 FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 AND lifted_at IS NULL) AS suspended,
          (SELECT checked_in_at FROM forge.attendance WHERE branch_id=$1 AND member_id=$2
            AND checked_in_at >= $3::timestamptz - make_interval(mins=>coalesce(
              (SELECT (value->>'duplicateCheckInMinutes')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),60))
            ORDER BY checked_in_at DESC LIMIT 1) AS duplicate,
          coalesce((SELECT sum(i.total_minor - coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))
            FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status IN ('open','partially_paid')),0)::float8 AS amount),
        saved AS (INSERT INTO forge.attendance (id,branch_id,member_id,gym_day,checked_in_at,source,override_reason,recorded_by,created_at)
          SELECT $5,$1,$2,$4::date,$3::timestamptz,$6,$7::text,$8,$3::timestamptz FROM found WHERE NOT suspended AND duplicate IS NULL AND $9::bool)
        SELECT suspended,duplicate,amount FROM found
        """;

    private const string BookingFactsSql = $"""
        SELECT (SELECT value::text FROM forge.settings WHERE branch_id=$1 AND key='policies'),
          held.id,held.class_id,held.member_id,held.status,held.waitlist_seq,
          EXISTS (SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$3 AND status IN ('active','scheduled')
            AND start_date<=$4::date AND end_date>=$4::date AND (cancel_effective_date IS NULL OR cancel_effective_date>$4::date)),
          totals.booked,totals.sequence
        FROM (SELECT count(*) FILTER (WHERE status IN {ClassStore.SeatStatuses})::int AS booked,coalesce(max(waitlist_seq),0)::int AS sequence
          FROM forge.bookings WHERE class_id=$2 AND branch_id=$1) totals
        LEFT JOIN LATERAL (SELECT id,class_id,member_id,status,waitlist_seq FROM forge.bookings
          WHERE branch_id=$1 AND class_id=$2 AND member_id=$3 AND status IN ('booked','waitlisted','attended','no_show') LIMIT 1) held ON true
        """;

    private const string InsertBookingSql = """
        INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,waitlist_seq,late_cancel,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6::int,false,$7,$8::timestamptz)
        """;

    public async Task<CheckInOutcome> SaveCheckInAsync(NewCheckIn checkIn, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(checkIn);
        return (await sql.QuerySingleAsync(
            SaveCheckInSql,
            [
                checkIn.BranchId, checkIn.MemberId, checkIn.CheckedInAt, checkIn.GymDay, checkIn.Id, checkIn.Source, checkIn.OverrideReason,
                checkIn.RecordedBy, checkIn.Allowed,
            ],
            row => new CheckInOutcome(row.GetBoolean(0), row.IsDBNull(1) ? null : row.GetFieldValue<Instant>(1), (long)row.GetDouble(2)),
            cancellationToken).ConfigureAwait(false))!;
    }

    public async Task<BookingFacts> BookingFactsAsync(
        string branchId, string classId, string memberId, string classDay, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            BookingFactsSql,
            [branchId, classId, memberId, classDay],
            row => new BookingFacts(
                row.IsDBNull(0) ? null : row.GetString(0),
                row.IsDBNull(1)
                    ? null
                    : new BookingCreated(row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.IsDBNull(5) ? null : row.GetInt32(5)),
                row.GetBoolean(6),
                row.GetInt32(7),
                row.GetInt32(8)),
            cancellationToken).ConfigureAwait(false))!;

    public async Task<bool> SuspendedAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.member_suspensions WHERE branch_id=$1::text AND member_id=$2::text AND lifted_at IS NULL",
            [branchId, memberId],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public Task InsertBookingAsync(
        string id, string branchId, string classId, string memberId, string status, int? waitlistSeq, string createdBy, Instant createdAt,
        CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertBookingSql, [id, branchId, classId, memberId, status, waitlistSeq, createdBy, createdAt], cancellationToken);
}
