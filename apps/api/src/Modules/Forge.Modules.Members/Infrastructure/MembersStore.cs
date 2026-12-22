using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Members.Application;
using Forge.SharedKernel.Identifiers;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Members.Infrastructure;

internal sealed class MembersStore(ISqlExecutor sql) : IMembersStore
{
    private const string MemberColumns = """
        m.id,m.branch_id,m.member_code,m.first_name,m.last_name,m.phone,m.email,m.notes,m.status,m.version,m.created_at,
        m.allow_duplicate_phone,m.duplicate_phone_reason
        """;

    /// <summary>
    /// <c>forge.member_access_status(branch, m.id, $3)</c> as a plain SQL expression (first match wins), so the
    /// list can filter and page on it. Same rule as the Memberships module's <c>MemberAccess.Status</c>.
    /// </summary>
    private const string AccessStatusSql = """
        CASE
          WHEN m.status='anonymized' THEN 'anonymized'
          WHEN EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=m.branch_id AND s.member_id=m.id
            AND s.status='active' AND s.start_date<=$3::date AND s.end_date+greatest(coalesce((SELECT (st.value->>'graceDays')::int
              FROM forge.settings st WHERE st.branch_id=m.branch_id AND st.key='policies'),0),0)>=$3::date) THEN 'active'
          WHEN EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=m.branch_id AND s.member_id=m.id AND s.status='frozen') THEN 'frozen'
          WHEN EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=m.branch_id AND s.member_id=m.id
            AND s.status='scheduled' AND s.start_date>$3::date) THEN 'scheduled'
          WHEN EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=m.branch_id AND s.member_id=m.id) THEN 'expired'
          ELSE 'none'
        END
        """;

    private const string ListSql = $"""
        SELECT id,member_code,first_name,last_name,phone,access_status,version FROM (
          SELECT m.id,m.member_code,m.first_name,m.last_name,m.phone,m.version,{AccessStatusSql} AS access_status
          FROM forge.members m
          WHERE m.branch_id=$1 AND m.status<>'anonymized' AND ($2::text IS NULL OR m.search_text ILIKE $2)
            AND ($5::text IS NULL OR m.id>$5) AND m.created_at<=$6
            AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
              WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$7))
            AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
              WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$8))
            AND (NOT $9::bool OR EXISTS (SELECT 1 FROM (
                SELECT s.id,s.end_date FROM forge.memberships s WHERE s.member_id=m.id AND s.branch_id=$1
                  AND s.status IN ('active','expired') AND s.cancel_effective_date IS NULL
                ORDER BY s.end_date DESC,s.id LIMIT 1
              ) renewal WHERE abs(renewal.end_date-$3::date)<=coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14) AND NOT EXISTS
                (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id=renewal.id)))
        ) listed
        WHERE ($4::text IS NULL OR access_status=$4)
        ORDER BY id LIMIT $10
        """;

    private const string FinancialsSql = """
        SELECT
          (SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void'),
          (SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.invoices i ON i.id=a.invoice_id
            WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'),
          (SELECT coalesce(sum(amount_minor),0) FROM forge.payments WHERE branch_id=$1 AND member_id=$2),
          (SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.payments p ON p.id=a.payment_id
            WHERE p.branch_id=$1 AND p.member_id=$2),
          (SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id
            WHERE p.branch_id=$1 AND p.member_id=$2)
        """;

    private const string DeleteCountsSql = """
        SELECT
          EXISTS(SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active),
          (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status IN ('active','frozen','scheduled')),
          (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2),
          (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void'),
          (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2),
          (SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void'),
          (SELECT coalesce(sum(al.amount_minor),0) FROM forge.payment_allocations al JOIN forge.invoices i ON i.id=al.invoice_id
            WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'),
          (SELECT count(*)::int FROM forge.payments WHERE branch_id=$1 AND member_id=$2),
          (SELECT count(*)::int FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id WHERE p.branch_id=$1 AND p.member_id=$2),
          (SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND member_id=$2),
          (SELECT count(*)::int FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2),
          EXISTS(SELECT 1 FROM forge.users WHERE member_id=$2),
          coalesce((SELECT mfa_enabled FROM forge.users WHERE id=$3), false)
        """;

    private static readonly string[] DeleteStatements =
    [
        "DELETE FROM forge.trainer_assignments WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.bookings WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.consents WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.assessments WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.workout_plan_versions WHERE plan_id IN (SELECT id FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2)",
        "DELETE FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2",
        "UPDATE forge.biometric_punch_events SET member_id=NULL WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.reminder_jobs WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.export_artifacts WHERE branch_id=$1 AND member_id=$2",
        "DELETE FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND NOT active",
        "UPDATE forge.leads SET converted_member_id=NULL WHERE branch_id=$1 AND converted_member_id=$2",
    ];

    private static readonly string[] DeleteAccountStatements =
    [
        "DELETE FROM forge.sessions WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1)",
        "DELETE FROM forge.mfa_challenges WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1)",
        "DELETE FROM forge.mfa_credentials WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1)",
        "DELETE FROM forge.mfa_recovery_codes WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1)",
        "DELETE FROM forge.user_branches WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1)",
        """
        INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id)
        SELECT auth_user_id,$1 FROM forge.users WHERE member_id=$1 AND auth_user_id IS NOT NULL ON CONFLICT DO NOTHING
        """,
        "DELETE FROM forge.users WHERE member_id=$1",
    ];

    public async Task<MemberRecord?> FindAsync(string branchId, string memberId, string? ownTrainerId, bool forUpdate, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            $"""
            SELECT {MemberColumns} FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2
              AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
                WHERE t.member_id=m.id AND t.branch_id=m.branch_id AND t.trainer_id=$3 AND t.assigned_to IS NULL))
            {(forUpdate ? "FOR UPDATE OF m" : string.Empty)}
            """,
            [memberId, branchId, ownTrainerId],
            ReadMember,
            cancellationToken).ConfigureAwait(false);

    public Task LockPhoneAsync(string branchId, string phone, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext($1))", [$"phone:{branchId}:{phone}"], cancellationToken);

    public Task<string?> PhoneOwnerAsync(string branchId, string phone, string? exceptMemberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT member_code FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized'
              AND ($3::text IS NULL OR id<>$3) LIMIT 1
            """,
            [branchId, phone, exceptMemberId],
            row => (string?)row.GetString(0),
            cancellationToken);

    public async Task<int> NextMemberNumberAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ('*',1)
            ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+1 RETURNING last_number
            """,
            [],
            row => row.GetInt32(0),
            cancellationToken).ConfigureAwait(false);

    public Task InsertAsync(NewMember member, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(member);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,notes,allow_duplicate_phone,
              duplicate_phone_reason,legacy_reference,status,version,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active',1,$12)
            """,
            [member.Id, member.BranchId, member.MemberCode, member.FirstName, member.LastName, member.Phone, member.Email, member.Notes,
                member.AllowDuplicatePhone, member.DuplicatePhoneReason, member.LegacyReference, member.CreatedAt],
            cancellationToken);
    }

    public Task UpdateAsync(string memberId, MemberChanges changes, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(changes);
        return sql.ExecuteAsync(
            """
            UPDATE forge.members SET first_name=$2,last_name=$3,phone=$4,email=$5,notes=$6,
              allow_duplicate_phone=$7,duplicate_phone_reason=$8,version=version+1 WHERE id=$1
            """,
            [memberId, changes.FirstName, changes.LastName, changes.Phone, changes.Email, changes.Notes, changes.AllowDuplicatePhone, changes.DuplicatePhoneReason],
            cancellationToken);
    }

    public Task<IReadOnlyList<MemberListRow>> ListAsync(MemberListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        return sql.QueryAsync(
            ListSql,
            [query.BranchId, query.Pattern, Day(query.Today), query.AccessStatus, query.After, query.HighWater, query.OwnTrainerId,
                query.TrainerId, query.RenewalDue, query.Take],
            row => new MemberListRow(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), Text(row, 4), row.GetString(5), row.GetInt32(6)),
            cancellationToken);
    }

    public async Task<MemberFinancials> FinancialsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            FinancialsSql,
            [branchId, memberId],
            row => new MemberFinancials(
                Long(row, 0) - Long(row, 1),
                Long(row, 2) - Long(row, 3) - Long(row, 4)),
            cancellationToken).ConfigureAwait(false))!;

    public Task<IReadOnlyList<AttendanceRow>> RecentAttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,checked_in_at,gym_day::text,source FROM forge.attendance
            WHERE branch_id=$1 AND member_id=$2 ORDER BY checked_in_at DESC,id LIMIT 10
            """,
            [branchId, memberId],
            row => new AttendanceRow(row.GetString(0), row.GetFieldValue<Instant>(1), row.GetString(2), row.GetString(3)),
            cancellationToken);

    public Task<IReadOnlyList<TrainerHistoryRow>> TrainerHistoryAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT ta.id,ta.trainer_id,t.name,ta.assigned_from::text,ta.assigned_to::text
            FROM forge.trainer_assignments ta
            LEFT JOIN forge.trainers t ON t.id=ta.trainer_id AND t.branch_id=ta.branch_id
            WHERE ta.branch_id=$1 AND ta.member_id=$2
            ORDER BY ta.assigned_from DESC,ta.id DESC LIMIT 25
            """,
            [branchId, memberId],
            row => new TrainerHistoryRow(row.GetString(0), row.GetString(1), Text(row, 2), row.GetString(3), Text(row, 4)),
            cancellationToken);

    public Task<IReadOnlyList<UpcomingBookingRow>> UpcomingBookingsAsync(string branchId, string memberId, Instant now, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT b.id,b.class_id,c.name,c.starts_at,b.status,b.waitlist_seq
            FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id
            WHERE b.branch_id=$1 AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=$3
            ORDER BY c.starts_at ASC,b.id ASC LIMIT 25
            """,
            [branchId, memberId, now],
            row => new UpcomingBookingRow(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetFieldValue<Instant>(3), row.GetString(4),
                row.IsDBNull(5) ? null : row.GetInt32(5)),
            cancellationToken);

    public Task<IReadOnlyList<MembershipRow>> MembershipsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT s.id,s.status,s.start_date::text,s.end_date::text,p.name,v.version_no,s.price_minor,s.currency,s.cancel_effective_date::text
            FROM forge.memberships s
            JOIN forge.plan_versions v ON v.id=s.plan_version_id
            JOIN forge.plans p ON p.id=v.plan_id
            WHERE s.branch_id=$1 AND s.member_id=$2 ORDER BY s.start_date DESC,s.id
            """,
            [branchId, memberId],
            row => new MembershipRow(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), Long(row, 6),
                row.GetString(7), Text(row, 8)),
            cancellationToken);

    public Task<IReadOnlyList<MembershipEventRow>> EventsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT e.id,e.membership_id,e.type,e.occurred_on::text,e.payload::text
            FROM forge.membership_events e JOIN forge.memberships s ON s.id=e.membership_id
            WHERE e.branch_id=$1 AND s.member_id=$2 ORDER BY e.created_at DESC,e.id LIMIT 200
            """,
            [branchId, memberId],
            row => new MembershipEventRow(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4)),
            cancellationToken);

    public Task<IReadOnlyList<InvoiceExportRow>> InvoicesAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,number,status,total_minor,currency,issue_date::text
            FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 ORDER BY issue_date,id
            """,
            [branchId, memberId],
            row => new InvoiceExportRow(row.GetString(0), row.GetString(1), row.GetString(2), Long(row, 3), row.GetString(4), row.GetString(5)),
            cancellationToken);

    public Task<IReadOnlyList<AttendanceExportRow>> AttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id,gym_day::text,source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY gym_day,id",
            [branchId, memberId],
            row => new AttendanceExportRow(row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken);

    public Task<IReadOnlyList<DeletionRequestRow>> DeletionRequestsAsync(string branchId, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,member_id,status,reason,created_at
            FROM forge.deletion_requests WHERE branch_id=$1 ORDER BY created_at DESC,id LIMIT $2
            """,
            [branchId, limit],
            row => new DeletionRequestRow(row.GetString(0), row.GetString(1), row.GetString(2), Text(row, 3), row.GetFieldValue<Instant>(4)),
            cancellationToken);

    public Task<string?> TrainerStatusAsync(string branchId, string trainerId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT status FROM forge.trainers WHERE id=$1 AND branch_id=$2 FOR SHARE",
            [trainerId, branchId],
            row => (string?)row.GetString(0),
            cancellationToken);

    public async Task AssignTrainerAsync(
        string branchId, string memberId, string trainerId, string assignmentId, LocalDate today, string actorUserId, Instant now, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
            "UPDATE forge.trainer_assignments SET assigned_to=$3::date WHERE branch_id=$1 AND member_id=$2 AND assigned_to IS NULL",
            [branchId, memberId, Day(today)],
            cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
            VALUES ($1,$2,$3,$4,$5::date,$6,$7)
            """,
            [assignmentId, branchId, memberId, trainerId, Day(today), actorUserId, now],
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<bool> HasPendingErasureAsync(string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.auth_erasure_tasks WHERE member_id=$1 LIMIT 1", [memberId], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public async Task<bool> HasActiveLegalHoldAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active LIMIT 1",
            [branchId, memberId],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public async Task AnonymizeAsync(string branchId, string memberId, string actorUserId, Instant now, CancellationToken cancellationToken)
    {
        (string Sql, object?[] Args)[] statements =
        [
            ("""
             UPDATE forge.members SET first_name='Anonymized',last_name='Member',phone=NULL,email=NULL,notes=NULL,
               legacy_reference=NULL,allow_duplicate_phone=false,duplicate_phone_reason=NULL,
               status='anonymized',anonymized_at=$3,version=version+1 WHERE id=$2 AND branch_id=$1
             """, [branchId, memberId, now]),
            ("""
             UPDATE forge.leads SET first_name='Anonymized',last_name='Lead',phone='',email=NULL,lost_reason=NULL
             WHERE branch_id=$1 AND converted_member_id=$2
             """, [branchId, memberId]),
            ("""
             UPDATE forge.sessions SET revoked_at=$2,revoke_reason='member_anonymized'
             WHERE user_id IN (SELECT id FROM forge.users WHERE member_id=$1) AND revoked_at IS NULL
             """, [memberId, now]),
            ("""
             INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id)
             SELECT auth_user_id,$1 FROM forge.users WHERE member_id=$1 AND auth_user_id IS NOT NULL ON CONFLICT DO NOTHING
             """, [memberId]),
            ("""
             UPDATE forge.users SET status='disabled',email='anonymized+'||id||'@anonymized.invalid',
               display_name='Anonymized Member',auth_change_pending=true,version=version+1 WHERE member_id=$1
             """, [memberId]),
            ("""
             UPDATE forge.deletion_requests SET status='approved',reviewed_by_user_id=$3,reviewed_at=$4
             WHERE member_id=$2 AND branch_id=$1 AND status='pending'
             """, [branchId, memberId, actorUserId, now]),
            ("UPDATE forge.export_artifacts SET snapshot=NULL,deleted_at=$3 WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL",
             [branchId, memberId, now]),
        ];
        foreach (var (statement, args) in statements)
        {
            await sql.ExecuteAsync(statement, args, cancellationToken).ConfigureAwait(false);
        }

        await TombstoneAsync(branchId, memberId, "anonymize_member", "owner_approved", actorUserId, now, cancellationToken).ConfigureAwait(false);
    }

    public async Task<DeleteCounts> DeleteCountsAsync(string branchId, string memberId, string actorUserId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            DeleteCountsSql,
            [branchId, memberId, actorUserId],
            row => new DeleteCounts(
                row.GetBoolean(0), row.GetInt32(1), row.GetInt32(2), row.GetInt32(3), row.GetInt32(4), Long(row, 5) - Long(row, 6),
                row.GetInt32(7), row.GetInt32(8), row.GetInt32(9), row.GetInt32(10), row.GetBoolean(11), row.GetBoolean(12)),
            cancellationToken).ConfigureAwait(false))!;

    public Task<IReadOnlyList<BiometricDeviceUser>> BiometricUsersAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT device_serial,external_user_id FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2",
            [branchId, memberId],
            row => new BiometricDeviceUser(row.GetString(0), row.GetString(1)),
            cancellationToken);

    public async Task DeleteAsync(string branchId, string memberId, string actorUserId, Instant now, CancellationToken cancellationToken)
    {
        foreach (var statement in DeleteStatements)
        {
            await sql.ExecuteAsync(statement, [branchId, memberId], cancellationToken).ConfigureAwait(false);
        }

        await sql.QueryAsync("SELECT id FROM forge.users WHERE member_id=$1 FOR UPDATE", [memberId], row => row.GetString(0), cancellationToken)
            .ConfigureAwait(false);
        foreach (var statement in DeleteAccountStatements)
        {
            await sql.ExecuteAsync(statement, [memberId], cancellationToken).ConfigureAwait(false);
        }

        await TombstoneAsync(branchId, memberId, "delete_member", "owner_verified_delete", actorUserId, now, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Removes the member row itself, after the audit event is written.</summary>
    public Task RemoveMemberAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("DELETE FROM forge.members WHERE id=$1 AND branch_id=$2", [memberId, branchId], cancellationToken);

    public Task<IReadOnlyList<string>> ErasureTasksAsync(string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync("SELECT auth_user_id::text FROM forge.auth_erasure_tasks WHERE member_id=$1", [memberId], row => row.GetString(0), cancellationToken);

    public Task CompleteErasureTaskAsync(string authUserId, string memberId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("DELETE FROM forge.auth_erasure_tasks WHERE auth_user_id=$1::uuid AND member_id=$2", [authUserId, memberId], cancellationToken);

    public Task<IReadOnlyList<PendingErasure>> PendingErasureTasksAsync(int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT auth_user_id::text, member_id FROM forge.auth_erasure_tasks ORDER BY created_at, auth_user_id LIMIT $1",
            [limit],
            row => new PendingErasure(row.GetString(0), row.GetString(1)),
            cancellationToken);

    private Task<int> TombstoneAsync(string branchId, string memberId, string action, string reason, string actorUserId, Instant now, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.privacy_action_tombstones (id,branch_id,target_type,target_id,action_type,effective_at,reason_code,created_by,created_at)
            VALUES ($1,$2,'member',$3,$4,$5,$6,$7,$5)
            """,
            [ForgeId.New("pat"), branchId, memberId, action, now, reason, actorUserId],
            ct);

    private static MemberRecord ReadMember(DbDataReader row) => new(
        row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), Text(row, 5), Text(row, 6), Text(row, 7),
        row.GetString(8), row.GetInt32(9), row.GetFieldValue<Instant>(10), row.GetBoolean(11), Text(row, 12));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static long Long(DbDataReader row, int ordinal) => Convert.ToInt64(row.GetValue(ordinal), System.Globalization.CultureInfo.InvariantCulture);

    private static string Day(LocalDate day) => LocalDatePattern.Iso.Format(day);
}
