using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Application.Complaints;
using NodaTime;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from complaints.ts.</summary>
internal sealed class ComplaintStore(ISqlExecutor sql) : IComplaintStore
{
    private const string Select = """
        SELECT c.id,c.member_id,CASE WHEN m.id IS NULL THEN NULL ELSE trim(m.first_name||' '||m.last_name) END,m.member_code,
          c.category,c.priority,c.subject,c.details,c.status,c.assignee_user_id,u.display_name,c.resolution,c.created_by,c.created_at,
          c.updated_at,c.resolved_at,c.version
        FROM forge.complaints c
        LEFT JOIN forge.members m ON m.id=c.member_id AND m.branch_id=c.branch_id
        LEFT JOIN forge.users u ON u.id=c.assignee_user_id
        """;

    private const string Rank = "CASE c.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END";
    private const string CreatedAt = "date_trunc('milliseconds',c.created_at)";

    private const string ListSql = $"""
        {Select} WHERE c.branch_id=$1 AND ($2::text IS NULL OR c.status=$2)
          AND ($3::int IS NULL OR {Rank} > $3::int OR ({Rank} = $3::int AND ({CreatedAt} < $4::timestamptz
            OR ({CreatedAt} = $4::timestamptz AND c.id > $5::text))))
        ORDER BY {Rank},{CreatedAt} DESC,c.id LIMIT $6
        """;

    private const string ActiveStaffSql = """
        SELECT 1 FROM forge.users u JOIN forge.user_branches ub ON ub.user_id=u.id AND ub.branch_id=$2
        WHERE u.id=$1 AND u.status='active' AND u.role IN ('owner','manager','reception','trainer')
        """;

    private const string InsertSql = """
        INSERT INTO forge.complaints (id,branch_id,member_id,category,priority,subject,details,status,assignee_user_id,created_by,created_at,updated_at,version)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'open',$8,$9,$10,$10,1)
        """;

    private const string LockSql = """
        SELECT id,status,priority,assignee_user_id,resolution,resolved_at,version FROM forge.complaints WHERE id=$1 AND branch_id=$2 FOR UPDATE
        """;

    private const string UpdateSql = """
        UPDATE forge.complaints SET status=$2,priority=$3,assignee_user_id=$4,resolution=$5,resolved_at=$6,
          updated_at=now(),version=version+1 WHERE id=$1
        """;

    public Task<IReadOnlyList<Complaint>> ListAsync(string branchId, string? status, ComplaintCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(ListSql, [branchId, status, after?.Rank, after?.CreatedAt, after?.Id, take], Read, cancellationToken);

    public async Task<Complaint> GetAsync(string complaintId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync($"{Select} WHERE c.id=$1", [complaintId], Read, cancellationToken).ConfigureAwait(false))!;

    public async Task<bool> IsActiveStaffAsync(string branchId, string userId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(ActiveStaffSql, [userId, branchId], _ => true, cancellationToken).ConfigureAwait(false);

    public Task InsertAsync(NewComplaint complaint, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(complaint);
        return sql.ExecuteAsync(
            InsertSql,
            [complaint.Id, complaint.BranchId, complaint.MemberId, complaint.Category, complaint.Priority, complaint.Subject, complaint.Details,
                complaint.AssigneeUserId, complaint.CreatedBy, complaint.CreatedAt],
            cancellationToken);
    }

    public Task<ComplaintState?> LockAsync(string branchId, string complaintId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            LockSql,
            [complaintId, branchId],
            row => (ComplaintState?)new ComplaintState(
                row.GetString(0), row.GetString(1), row.GetString(2), Text(row, 3), Text(row, 4), Time(row, 5), row.GetInt32(6)),
            cancellationToken);

    public Task UpdateAsync(ComplaintState complaint, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(complaint);
        return sql.ExecuteAsync(
            UpdateSql,
            [complaint.Id, complaint.Status, complaint.Priority, complaint.AssigneeUserId, complaint.Resolution, complaint.ResolvedAt],
            cancellationToken);
    }

    private static Complaint Read(DbDataReader row) => new(
        row.GetString(0), Text(row, 1), Text(row, 2), Text(row, 3), row.GetString(4), row.GetString(5), row.GetString(6), row.GetString(7), row.GetString(8),
        Text(row, 9), Text(row, 10), Text(row, 11), row.GetString(12), JsTimestamp.Format(row.GetFieldValue<Instant>(13)),
        JsTimestamp.Format(row.GetFieldValue<Instant>(14)), JsTimestamp.Format(Time(row, 15)), row.GetInt32(16));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? Time(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
