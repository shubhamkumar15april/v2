using Forge.Application.Abstractions;
using Forge.Modules.Operations.Application.Maintenance;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from operations.ts (maintenance tasks).</summary>
internal sealed class MaintenanceStore(ISqlExecutor sql) : IMaintenanceStore
{
    private const string ListSql = """
        SELECT id,asset_id AS "assetId",description,due_on AS "dueOn",status,assignee_user_id AS "assigneeUserId",
          status<>'done' AND due_on<$2 AS overdue,version FROM forge.maintenance_tasks
        WHERE branch_id=$1 AND ($3::bool IS NULL OR (status='done', due_on, id) > ($3::bool, $4::date, $5::text))
        ORDER BY status='done',due_on,id LIMIT $6
        """;

    private const string AssignableSql = """
        SELECT 1 FROM forge.user_branches ub JOIN forge.users u ON u.id=ub.user_id
        WHERE ub.branch_id=$1 AND u.id=$2 AND u.status='active' AND u.role<>'member'
        """;

    private const string InsertSql = """
        INSERT INTO forge.maintenance_tasks (id,branch_id,asset_id,description,due_on,status,version,assignee_user_id,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,'open',1,$6,$7,$8)
        """;

    private const string UpdateSql = """
        UPDATE forge.maintenance_tasks SET status=$2::text,assignee_user_id=$3,version=version+1,
          completed_at=CASE WHEN $2::text='done' THEN coalesce(completed_at,now()) END WHERE id=$1
        """;

    public Task<IReadOnlyList<MaintenanceTaskItem>> ListAsync(
        string branchId, string today, MaintenanceCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            ListSql,
            [branchId, today, after?.Done, after?.DueOn, after?.Id, take],
            row => new MaintenanceTaskItem(
                row.GetString(0), row.GetString(1), row.GetString(2), LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(3)),
                row.GetString(4), row.IsDBNull(5) ? null : row.GetString(5), row.GetBoolean(6), row.GetInt32(7)),
            cancellationToken);

    public async Task<bool> AssetExistsAsync(string assetId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.assets WHERE id=$1 AND branch_id=$2", [assetId, branchId], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public async Task<bool> IsAssignableStaffAsync(string branchId, string userId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(AssignableSql, [branchId, userId], _ => true, cancellationToken).ConfigureAwait(false);

    public Task InsertAsync(NewMaintenanceTask task, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(task);
        return sql.ExecuteAsync(
            InsertSql,
            [task.Id, task.BranchId, task.AssetId, task.Description, task.DueOn, task.AssigneeUserId, task.CreatedBy, task.CreatedAt],
            cancellationToken);
    }

    public Task<MaintenanceTaskForUpdate?> LockAsync(string id, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,version,status,assignee_user_id FROM forge.maintenance_tasks WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [id, branchId],
            row => new MaintenanceTaskForUpdate(row.GetString(0), row.GetInt32(1), row.GetString(2), row.IsDBNull(3) ? null : row.GetString(3)),
            cancellationToken);

    public Task UpdateAsync(string id, string status, string? assigneeUserId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(UpdateSql, [id, status, assigneeUserId], cancellationToken);
}
