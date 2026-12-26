using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Portal.Application;
using NodaTime;

namespace Forge.Modules.Portal.Infrastructure;

/// <summary>SQL from portal.ts with explicit parameter casts; <c>jsonb_agg</c> aggregates are split into plain row queries.</summary>
internal sealed class PortalStore(ISqlExecutor sql) : IPortalStore
{
    public Task<PlanRow?> LockPlanAsync(string id, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,title,member_id FROM forge.workout_plans WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [id, branchId],
            row => new PlanRow(row.GetString(0), row.GetString(2), row.GetString(1)),
            cancellationToken);

    public Task InsertPlanAsync(string id, string branchId, string memberId, string trainerId, string title, Instant createdAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "INSERT INTO forge.workout_plans (id,branch_id,member_id,trainer_id,title,created_at) VALUES ($1,$2,$3,$4,$5,$6::timestamptz)",
            [id, branchId, memberId, trainerId, title, createdAt],
            cancellationToken);

    public async Task<int> LastVersionAsync(string planId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT coalesce(max(version_no),0) AS last FROM forge.workout_plan_versions WHERE plan_id=$1", [planId], row => row.GetInt32(0), cancellationToken)
            .ConfigureAwait(false);

    public Task InsertVersionAsync(string id, string planId, int versionNo, string content, string createdBy, Instant createdAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "INSERT INTO forge.workout_plan_versions (id,plan_id,version_no,content,created_by,created_at) VALUES ($1,$2,$3::int,$4::jsonb,$5,$6::timestamptz)",
            [id, planId, versionNo, content, createdBy, createdAt],
            cancellationToken);

    public Task<VersionRow?> LockVersionAsync(string versionId, string planId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,version_no,published_at FROM forge.workout_plan_versions WHERE id=$1 AND plan_id=$2 FOR UPDATE",
            [versionId, planId],
            row => new VersionRow(row.GetString(0), planId, row.GetInt32(1), string.Empty, OptionalInstant(row, 2), default),
            cancellationToken);

    public Task PublishAsync(string versionId, Instant publishedAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.workout_plan_versions SET published_at=$2::timestamptz WHERE id=$1", [versionId, publishedAt], cancellationToken);

    public Task<IReadOnlyList<PlanListRow>> PlansAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT p.id,p.title,p.trainer_id FROM forge.workout_plans p WHERE p.branch_id=$1 AND p.member_id=$2 ORDER BY p.created_at DESC,p.id",
            [branchId, memberId],
            row => new PlanListRow(row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken);

    public Task<IReadOnlyList<VersionRow>> VersionsAsync(IReadOnlyList<string> planIds, bool publishedOnly, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT v.id,v.plan_id,v.version_no,v.content::text,v.published_at,v.created_at FROM forge.workout_plan_versions v
            WHERE v.plan_id = ANY($1::text[]) AND (NOT $2::bool OR v.published_at IS NOT NULL) ORDER BY v.plan_id,v.version_no
            """,
            [planIds.ToArray(), publishedOnly],
            row => new VersionRow(
                row.GetString(0), row.GetString(1), row.GetInt32(2), row.GetString(3), OptionalInstant(row, 4), row.GetFieldValue<Instant>(5)),
            cancellationToken);

    public Task InsertConsentAsync(
        string id, string branchId, string memberId, string purpose, Instant grantedAt, string evidenceNote, string recordedBy, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.consents (id,branch_id,member_id,purpose,granted_at,evidence_note,recorded_by,created_at)
            VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7,$5::timestamptz)
            """,
            [id, branchId, memberId, purpose, grantedAt, evidenceNote, recordedBy],
            cancellationToken);

    public async Task<(string Id, string MemberId)?> ConsentAsync(string id, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync<(string, string)?>(
            "SELECT id,member_id FROM forge.consents WHERE id=$1 AND branch_id=$2", [id, branchId], row => (row.GetString(0), row.GetString(1)), cancellationToken)
            .ConfigureAwait(false);

    public async Task<Instant> WithdrawConsentAsync(string id, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            UPDATE forge.consents SET withdrawn_at=coalesce(withdrawn_at,now()) WHERE id=$1 AND branch_id=$2
            RETURNING withdrawn_at
            """,
            [id, branchId],
            row => row.GetFieldValue<Instant>(0),
            cancellationToken).ConfigureAwait(false);

    public Task<IReadOnlyList<ConsentRow>> ConsentsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,purpose,evidence_note,granted_at,withdrawn_at
            FROM forge.consents WHERE branch_id=$1 AND member_id=$2 ORDER BY granted_at DESC,id
            """,
            [branchId, memberId],
            row => new ConsentRow(row.GetString(0), row.GetString(1), row.GetString(2), row.GetFieldValue<Instant>(3), OptionalInstant(row, 4)),
            cancellationToken);

    public async Task<bool> HasActiveAssessmentConsentAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.consents WHERE branch_id=$1 AND member_id=$2 AND purpose='assessments' AND withdrawn_at IS NULL LIMIT 1",
            [branchId, memberId],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    public Task<string?> LockActiveAssessmentConsentAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT id FROM forge.consents WHERE branch_id=$1 AND member_id=$2 AND purpose='assessments' AND withdrawn_at IS NULL
            ORDER BY granted_at DESC,id LIMIT 1 FOR UPDATE
            """,
            [branchId, memberId],
            row => row.GetString(0),
            cancellationToken);

    public async Task<string> NormalizeJsonAsync(string json, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync("SELECT $1::jsonb::text AS text", [json], row => row.GetString(0), cancellationToken).ConfigureAwait(false))!;

    public Task InsertAssessmentAsync(
        string id, string branchId, string memberId, string assessedOn, string assessorUserId, string measures, string consentId, Instant createdAt,
        CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,notes,consent_id,created_at)
            VALUES ($1,$2,$3,$4::date,$5,$6::jsonb,NULL,$7,$8::timestamptz)
            """,
            [id, branchId, memberId, assessedOn, assessorUserId, measures, consentId, createdAt],
            cancellationToken);

    public Task<IReadOnlyList<AssessmentRow>> AssessmentsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,assessed_on::text,assessor_user_id,measures::text,notes,consent_id
            FROM forge.assessments WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL ORDER BY assessed_on DESC,id
            """,
            [branchId, memberId],
            row => new AssessmentRow(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), Text(row, 4), Text(row, 5)),
            cancellationToken);

    public Task<IReadOnlyList<PortalMembership>> MembershipsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT s.id,s.status,s.start_date::text,s.end_date::text,p.name,v.version_no,s.price_minor::float8,s.currency,s.cancel_effective_date::text,s.auto_renew,
              f.status,f.start_date::text,f.planned_resume_date::text
            FROM forge.memberships s
            JOIN forge.plan_versions v ON v.id=s.plan_version_id
            JOIN forge.plans p ON p.id=v.plan_id
            LEFT JOIN LATERAL (SELECT status,start_date,planned_resume_date FROM forge.freezes WHERE membership_id=s.id AND branch_id=s.branch_id
              AND status IN ('active','scheduled') ORDER BY status LIMIT 1) f ON true
            WHERE s.branch_id=$1 AND s.member_id=$2 ORDER BY s.start_date DESC,s.id
            """,
            [branchId, memberId],
            row => new PortalMembership(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), (long)row.GetDouble(6),
                row.GetString(7), Text(row, 8), row.GetBoolean(9),
                row.IsDBNull(10) ? null : new PortalFreeze(row.GetString(10), row.GetString(11), row.GetString(12))),
            cancellationToken);

    public Task<IReadOnlyList<PortalInvoice>> InvoicesAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT i.id,i.number,i.status,i.total_minor::float8 AS "totalMinor",i.currency,
              (i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))::float8 AS "outstandingMinor"
            FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void' ORDER BY i.issue_date DESC,i.id
            """,
            [branchId, memberId],
            row => new PortalInvoice(row.GetString(0), row.GetString(1), row.GetString(2), (long)row.GetDouble(3), row.GetString(4), (long)row.GetDouble(5)),
            cancellationToken);

    public Task<IReadOnlyList<PortalAttendance>> RecentAttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id,gym_day::text,source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY checked_in_at DESC,id LIMIT 10",
            [branchId, memberId],
            row => new PortalAttendance(row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken);

    public Task<IReadOnlyList<BookingRow>> UpcomingBookingsAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT b.id,b.class_id,c.name,c.starts_at,b.status,c.delivery_mode,c.meeting_url,c.location
            FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
            WHERE b.branch_id=$1 AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=now() ORDER BY c.starts_at,b.id
            """,
            [branchId, memberId],
            row => new BookingRow(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetFieldValue<Instant>(3), row.GetString(4), row.GetString(5), Text(row, 6),
                Text(row, 7)),
            cancellationToken);

    public Task<IReadOnlyList<PortalAnnouncement>> MemberAnnouncementsAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,title,body FROM forge.announcements WHERE branch_id=$1 AND audience='members'
              AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()) ORDER BY publish_at DESC
            """,
            [branchId],
            row => new PortalAnnouncement(row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken);

    public Task<string?> PendingDeletionRequestAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<string?>(
            "SELECT id FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2 AND status='pending' ORDER BY created_at,id LIMIT 1",
            [branchId, memberId],
            row => row.GetString(0),
            cancellationToken);

    public Task InsertDeletionRequestAsync(
        string id, string branchId, string memberId, string requestedBy, string reason, Instant createdAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.deletion_requests (id,branch_id,member_id,requested_by_user_id,reason,status,created_at)
            VALUES ($1,$2,$3,$4,$5,'pending',$6::timestamptz)
            """,
            [id, branchId, memberId, requestedBy, reason, createdAt],
            cancellationToken);

    public Task<IReadOnlyList<AssignedMember>> AssignedMembersAsync(string branchId, string trainerId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT m.id,m.member_code,m.first_name||' '||m.last_name
            FROM forge.members m JOIN forge.trainer_assignments a ON a.member_id=m.id AND a.branch_id=m.branch_id
            WHERE m.branch_id=$1 AND a.trainer_id=$2 AND a.assigned_to IS NULL AND m.status<>'anonymized' ORDER BY m.member_code
            """,
            [branchId, trainerId],
            row => new AssignedMember(row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken);

    public Task<IReadOnlyList<TrainerClassRow>> UpcomingClassesAsync(string branchId, string trainerId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,name,starts_at,ends_at,capacity,delivery_mode,meeting_url,location,status FROM forge.classes
            WHERE branch_id=$1 AND trainer_id=$2 AND starts_at>=now() ORDER BY starts_at,id
            """,
            [branchId, trainerId],
            row => new TrainerClassRow(
                row.GetString(0), row.GetString(1), row.GetFieldValue<Instant>(2), row.GetFieldValue<Instant>(3), row.GetInt32(4), row.GetString(5),
                Text(row, 6), Text(row, 7), row.GetString(8)),
            cancellationToken);

    public Task<IReadOnlyList<TrainerTask>> MaintenanceTasksAsync(string branchId, string userId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,description,due_on::text,status,version FROM forge.maintenance_tasks
            WHERE branch_id=$1 AND assignee_user_id=$2 AND status<>'done' ORDER BY due_on,id
            """,
            [branchId, userId],
            row => new TrainerTask(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetInt32(4)),
            cancellationToken);

    public Task<IReadOnlyList<TrainerAnnouncement>> TrainerAnnouncementsAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id,title,body,audience FROM forge.announcements WHERE branch_id=$1 AND audience IN ('trainers','all_staff')
              AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()) ORDER BY publish_at DESC,id
            """,
            [branchId],
            row => new TrainerAnnouncement(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3)),
            cancellationToken);

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? OptionalInstant(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
