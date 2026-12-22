using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Application.Writes;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Memberships.Infrastructure;

/// <summary>memberships.ts SQL, verbatim apart from the renewal lookup, which now returns plain columns.</summary>
internal sealed class MembershipStore(ISqlExecutor sql) : IMembershipStore
{
    private const string MembershipColumns =
        "id,member_id,plan_version_id,start_date::text,end_date::text,status,cancel_effective_date::text";

    public Task<MembershipRecord?> FindAsync(string branchId, string membershipId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {MembershipColumns} FROM forge.memberships WHERE id=$1 AND branch_id=$2{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [membershipId, branchId],
            row => (MembershipRecord?)new MembershipRecord(
                row.GetString(0), row.GetString(1), row.GetString(2), Date(row, 3), Date(row, 4), row.GetString(5),
                row.IsDBNull(6) ? null : Date(row, 6)),
            cancellationToken);

    public Task<PlanVersionRecord?> PlanVersionAsync(string branchId, string planVersionId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT v.id,v.version_no,v.duration_days,v.price_minor,v.currency,p.name,p.active
            FROM forge.plan_versions v JOIN forge.plans p ON p.id=v.plan_id
            WHERE p.branch_id=$1 AND v.id=$2 FOR SHARE OF p
            """,
            [branchId, planVersionId],
            row => (PlanVersionRecord?)new PlanVersionRecord(
                row.GetString(0), row.GetInt32(1), row.GetInt32(2), row.GetInt64(3), row.GetString(4), row.GetString(5), row.GetBoolean(6)),
            cancellationToken);

    public async Task<bool> OverlapsAsync(string branchId, string memberId, LocalDate startDate, LocalDate endDate, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            SELECT 1 FROM forge.memberships m WHERE m.branch_id=$1 AND m.member_id=$2 AND m.status<>'cancelled'
              AND (m.start_date<=$4::date AND m.end_date>=$3::date OR EXISTS
                (SELECT 1 FROM forge.freezes f WHERE f.membership_id=m.id AND f.status IN ('scheduled','active')))
            LIMIT 1
            """,
            [branchId, memberId, Text(startDate), Text(endDate)],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public Task InsertAsync(NewMembership membership, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(membership);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,
              previous_membership_id,created_by,created_at)
            VALUES ($1,$2,$3,$4,$5::date,$6::date,$7,$8,$9,$10,$11,$12)
            """,
            [membership.Id, membership.BranchId, membership.MemberId, membership.PlanVersionId, Text(membership.StartDate), Text(membership.EndDate),
                membership.Status, membership.PriceMinor, membership.Currency, membership.PreviousMembershipId, membership.CreatedBy, membership.CreatedAt],
            cancellationToken);
    }

    public Task<RenewalRecord?> RenewalOfAsync(string branchId, string previousMembershipId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT s.id,s.start_date::text,s.end_date::text,s.status,i.id,i.number,i.total_minor,i.currency,i.status
            FROM forge.memberships s JOIN forge.invoices i ON i.membership_id=s.id
            WHERE s.branch_id=$1 AND s.previous_membership_id=$2
            """,
            [branchId, previousMembershipId],
            row => (RenewalRecord?)new RenewalRecord(
                new MembershipSummary(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3)),
                new RecordedInvoice(row.GetString(4), row.GetString(5), row.GetInt64(6), row.GetString(7), row.GetString(8))),
            cancellationToken);

    public async Task<bool> HasLaterAsync(string branchId, string memberId, LocalDate day, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status<>'cancelled' AND start_date>$3::date LIMIT 1",
            [branchId, memberId, Text(day)],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public Task<FreezePolicy?> FreezePolicyAsync(string branchId, string planVersionId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT v.freeze_allowed,v.max_freeze_days,coalesce((settings.value->>'maxFreezeDays')::int,30)
            FROM forge.plan_versions v LEFT JOIN forge.settings settings ON settings.branch_id=$2 AND settings.key='policies' WHERE v.id=$1
            """,
            [planVersionId, branchId],
            row => (FreezePolicy?)new FreezePolicy(row.GetBoolean(0), row.GetInt32(1), row.GetInt32(2)),
            cancellationToken);

    public Task<IReadOnlyList<FreezeRecord>> FreezesAsync(string branchId, string membershipId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id,status,start_date::text,remaining_days FROM forge.freezes WHERE membership_id=$1 AND branch_id=$2",
            [membershipId, branchId],
            ReadFreeze,
            cancellationToken);

    public Task InsertFreezeAsync(NewFreeze freeze, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(freeze);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.freezes (id,branch_id,membership_id,start_date,planned_resume_date,remaining_days,status,reason,created_by,created_at)
            VALUES ($1,$2,$3,$4::date,$5::date,$6,$7,$8,$9,$10)
            """,
            [freeze.Id, freeze.BranchId, freeze.MembershipId, Text(freeze.StartDate), Text(freeze.PlannedResumeDate), freeze.RemainingDays,
                freeze.Status, freeze.Reason, freeze.CreatedBy, freeze.CreatedAt],
            cancellationToken);
    }

    public Task SetStatusAsync(string membershipId, string status, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.memberships SET status=$2 WHERE id=$1", [membershipId, status], cancellationToken);

    public Task<FreezeRecord?> ActiveFreezeAsync(string branchId, string membershipId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,status,start_date::text,remaining_days FROM forge.freezes WHERE branch_id=$1 AND membership_id=$2 AND status='active' FOR UPDATE",
            [branchId, membershipId],
            row => (FreezeRecord?)ReadFreeze(row),
            cancellationToken);

    public async Task ResumeAsync(string membershipId, string freezeId, LocalDate resumedOn, LocalDate newEndDate, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
            "UPDATE forge.freezes SET status='resumed',resumed_on=$2::date,new_end_date=$3::date WHERE id=$1",
            [freezeId, Text(resumedOn), Text(newEndDate)],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            "UPDATE forge.memberships SET status='active',end_date=$2::date WHERE id=$1",
            [membershipId, Text(newEndDate)],
            cancellationToken).ConfigureAwait(false);
    }

    public Task<FreezeRecord?> FreezeAsync(string branchId, string membershipId, string freezeId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,status,start_date::text,remaining_days FROM forge.freezes WHERE id=$1 AND membership_id=$2 AND branch_id=$3 FOR UPDATE",
            [freezeId, membershipId, branchId],
            row => (FreezeRecord?)ReadFreeze(row),
            cancellationToken);

    public Task CancelFreezeAsync(string freezeId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.freezes SET status='cancelled' WHERE id=$1", [freezeId], cancellationToken);

    public Task ScheduleCancelAsync(string membershipId, LocalDate effective, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.memberships SET cancel_effective_date=$2::date WHERE id=$1", [membershipId, Text(effective)], cancellationToken);

    private static FreezeRecord ReadFreeze(DbDataReader row) => new(row.GetString(0), row.GetString(1), Date(row, 2), row.GetInt32(3));

    private static LocalDate Date(DbDataReader row, int ordinal) => LocalDatePattern.Iso.Parse(row.GetString(ordinal)).Value;

    private static string Text(LocalDate day) => LocalDatePattern.Iso.Format(day);
}
