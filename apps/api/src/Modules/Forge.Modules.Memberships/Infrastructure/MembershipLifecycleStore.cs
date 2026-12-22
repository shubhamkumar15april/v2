using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.Modules.Memberships.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Memberships.Infrastructure;

/// <summary>Statements from the former membership PL/pgSQL functions (20261207000400_membership_lifecycle.sql).</summary>
internal sealed class MembershipLifecycleStore(ISqlExecutor sql) : IMembershipLifecycleStore
{
    private const string LoadMembershipsSql = """
        SELECT id,status,start_date::text,end_date::text,cancel_effective_date::text
        FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 ORDER BY id
        """;

    private const string LoadFreezesSql = """
        SELECT f.id,f.membership_id,f.status,f.start_date::text,f.planned_resume_date::text,f.remaining_days
        FROM forge.freezes f JOIN forge.memberships m ON m.id=f.membership_id
        WHERE f.branch_id=$1 AND m.branch_id=$1 AND m.member_id=$2 ORDER BY f.id
        """;

    private const string CancelSql = """
        UPDATE forge.memberships SET status='cancelled', end_date=greatest(start_date,least(end_date,$3::date))
          WHERE id=$2 AND branch_id=$1 AND status IN ('active','scheduled','frozen')
          RETURNING member_id,end_date::text
        """;

    private const string CancelFreezesSql = """
        UPDATE forge.freezes SET status='cancelled' WHERE branch_id=$1 AND membership_id=$2 AND status IN ('scheduled','active')
        """;

    private const string CancelBookingsSql = """
        UPDATE forge.bookings b SET status='cancelled',cancelled_at=$4
          FROM forge.classes c JOIN forge.branches br ON br.id=c.branch_id
          WHERE c.id=b.class_id AND c.branch_id=$1 AND b.branch_id=$1
            AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=$3
            AND NOT EXISTS (
              SELECT 1 FROM forge.memberships o
              WHERE o.branch_id=$1 AND o.member_id=$2 AND o.id<>$5
                AND o.status IN ('active','scheduled','frozen')
                AND (c.starts_at AT TIME ZONE br.time_zone)::date BETWEEN o.start_date AND o.end_date)
        """;

    private const string AppendEventSql = """
        INSERT INTO forge.membership_events (id,branch_id,membership_id,event_key,type,occurred_on,actor_user_id,payload,created_at)
        VALUES ($1,$2,$3,$4,$5,$6::date,$7,$9::jsonb,$8)
        ON CONFLICT (event_key) DO NOTHING
        """;

    private const string MembersDueSql = """
        SELECT DISTINCT m.member_id FROM forge.memberships m
          WHERE m.branch_id=$1 AND (
            (m.status IN ('active','scheduled','frozen') AND m.cancel_effective_date<=$2::date)
            OR (m.status='scheduled' AND m.start_date<=$2::date)
            OR (m.status='active' AND m.end_date<$2::date)
            OR EXISTS (SELECT 1 FROM forge.freezes f WHERE f.membership_id=m.id AND f.branch_id=m.branch_id
              AND ((f.status='scheduled' AND f.start_date<=$2::date AND m.status='active')
                OR (f.status='active' AND f.planned_resume_date<=$2::date AND m.status='frozen')))
          ) ORDER BY m.member_id
        """;

    private const string SaveCheckpointSql = """
        INSERT INTO forge.job_checkpoints (id,branch_id,job_type,effective_through_gym_day,updated_at,last_successful_run_id)
          VALUES ($1,$2,'membership_lifecycle',$3::date,$4,$5)
          ON CONFLICT (branch_id,job_type) DO UPDATE SET effective_through_gym_day=excluded.effective_through_gym_day,
            updated_at=excluded.updated_at,last_successful_run_id=excluded.last_successful_run_id
        """;

    private const string RecordRunSql = """
        INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,
          effective_through_gym_day,status,processed_count,failed_count,safe_error_summary)
          VALUES ($1,$2,'membership_lifecycle',$3,$4,$5::date,$6::date,$7,$8,$9,$10)
        """;

    public Task LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync("SELECT id FROM forge.members WHERE id=$2 AND branch_id=$1 FOR UPDATE", [branchId, memberId], row => row.GetString(0), cancellationToken);

    public async Task<MemberLifecycleState> LoadAsync(string branchId, string memberId, CancellationToken cancellationToken)
    {
        var memberships = await sql.QueryAsync(
            LoadMembershipsSql,
            [branchId, memberId],
            row => new MembershipState(row.GetString(0), row.GetString(1), Date(row, 2), Date(row, 3), NullableDate(row, 4)),
            cancellationToken).ConfigureAwait(false);
        var freezes = await sql.QueryAsync(
            LoadFreezesSql,
            [branchId, memberId],
            row => new FreezeState(row.GetString(0), row.GetString(1), row.GetString(2), Date(row, 3), NullableDate(row, 4), row.IsDBNull(5) ? null : row.GetInt32(5)),
            cancellationToken).ConfigureAwait(false);
        var grace = await sql.QueryAsync(
            "SELECT greatest(coalesce((SELECT (value->>'graceDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),0),0)",
            [branchId],
            row => row.GetInt32(0),
            cancellationToken).ConfigureAwait(false);
        return new MemberLifecycleState(memberships, freezes, grace[0]);
    }

    public async Task<LocalDate?> CancelAsync(string branchId, string membershipId, LocalDate effective, Instant bookingCutoff, Instant now, CancellationToken cancellationToken)
    {
        var cancelled = await sql.QuerySingleAsync(CancelSql, [branchId, membershipId, Text(effective)], row => (Member: row.GetString(0), End: Date(row, 1)), cancellationToken).ConfigureAwait(false);
        if (cancelled.Member is null)
        {
            return null;
        }

        await sql.ExecuteAsync(CancelFreezesSql, [branchId, membershipId], cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(CancelBookingsSql, [branchId, cancelled.Member, bookingCutoff, now, membershipId], cancellationToken).ConfigureAwait(false);
        return cancelled.End;
    }

    public Task ActivateAsync(string membershipId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.memberships SET status='active' WHERE id=$1", [membershipId], cancellationToken);

    public async Task FreezeAsync(string membershipId, string freezeId, int remainingDays, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync("UPDATE forge.freezes SET status='active',remaining_days=$2 WHERE id=$1", [freezeId, remainingDays], cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.memberships SET status='frozen' WHERE id=$1", [membershipId], cancellationToken).ConfigureAwait(false);
    }

    public async Task ResumeAsync(string membershipId, string freezeId, LocalDate resumedOn, LocalDate newEndDate, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
            "UPDATE forge.freezes SET status='resumed',resumed_on=$2::date,new_end_date=$3::date WHERE id=$1",
            [freezeId, Text(resumedOn), Text(newEndDate)],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.memberships SET status='active',end_date=$2::date WHERE id=$1", [membershipId, Text(newEndDate)], cancellationToken).ConfigureAwait(false);
    }

    public Task ExpireAsync(string membershipId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.memberships SET status='expired' WHERE id=$1", [membershipId], cancellationToken);

    public Task AppendEventAsync(string branchId, string membershipId, string type, LocalDate day, string? actorUserId, Instant now, CancellationToken cancellationToken) =>
        AppendEventAsync(branchId, membershipId, type, day, actorUserId, "{}", now, cancellationToken);

    public Task AppendEventAsync(
        string branchId, string membershipId, string type, LocalDate day, string? actorUserId, string payloadJson, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            AppendEventSql,
            [ForgeId.New("me"), branchId, membershipId, $"{membershipId}:{type}:{Text(day)}", type, Text(day), actorUserId, now, payloadJson],
            cancellationToken);

    public async Task<IReadOnlyList<BranchClock>> ListBranchesAsync(CancellationToken cancellationToken) =>
        await sql.QueryAsync("SELECT id,time_zone FROM forge.branches ORDER BY id", [], row => new BranchClock(row.GetString(0), row.GetString(1)), cancellationToken).ConfigureAwait(false);

    public async Task<bool> TryLockBranchAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT pg_try_advisory_xact_lock(hashtextextended('lifecycle:'||$1::text,0))", [branchId], row => row.GetBoolean(0), cancellationToken).ConfigureAwait(false);

    public async Task<LocalDate?> CheckpointAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT effective_through_gym_day::text FROM forge.job_checkpoints WHERE branch_id=$1 AND job_type='membership_lifecycle'",
            [branchId],
            row => NullableDate(row, 0),
            cancellationToken).ConfigureAwait(false);

    public async Task<IReadOnlyList<string>> MembersDueAsync(string branchId, LocalDate today, CancellationToken cancellationToken) =>
        await sql.QueryAsync(MembersDueSql, [branchId, Text(today)], row => row.GetString(0), cancellationToken).ConfigureAwait(false);

    public Task SaveCheckpointAsync(string branchId, LocalDate through, string runId, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(SaveCheckpointSql, [ForgeId.New("jc"), branchId, Text(through), now, runId], cancellationToken);

    public Task RecordRunAsync(LifecycleRun run, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(run);
        return sql.ExecuteAsync(
            RecordRunSql,
            [
                run.Id, run.BranchId, run.StartedAt, run.CompletedAt, Text(run.From), Text(run.Through), run.Succeeded ? "completed" : "failed",
                run.Processed, run.Succeeded ? 0 : 1, run.SqlState,
            ],
            cancellationToken);
    }

    private static string Text(LocalDate date) => date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    private static LocalDate Date(DbDataReader row, int ordinal) => GymCalendar.ParseDate(row.GetString(ordinal));

    private static LocalDate? NullableDate(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : Date(row, ordinal);
}
