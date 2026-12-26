using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Application.Shifts;
using NodaTime;

namespace Forge.Modules.Organization.Infrastructure;

/// <summary>SQL from backoffice.ts (staff shifts).</summary>
internal sealed class ShiftStore(ISqlExecutor sql) : IShiftStore
{
    private const string Columns = "s.id,s.user_id,u.display_name,u.role,s.starts_at,s.ends_at,s.note,s.created_by,s.created_at";

    private const string ListSql = $"""
        SELECT {Columns} FROM forge.staff_shifts s JOIN forge.users u ON u.id=s.user_id
        WHERE s.branch_id=$1 AND s.ends_at>$2 AND s.starts_at<$3
          AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds',s.starts_at),s.id) > ($4::timestamptz,$5::text))
        ORDER BY date_trunc('milliseconds',s.starts_at),s.id LIMIT $6
        """;

    private const string ActiveStaffSql = """
        SELECT 1 FROM forge.users u JOIN forge.user_branches ub ON ub.user_id=u.id AND ub.branch_id=$2
        WHERE u.id=$1 AND u.status='active' AND u.role IN ('owner','manager','reception','trainer')
        """;

    private const string InsertSql = """
        INSERT INTO forge.staff_shifts (id,branch_id,user_id,starts_at,ends_at,note,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        """;

    public Task<IReadOnlyList<StaffShift>> ListAsync(
        string branchId, Instant from, Instant until, ShiftCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(ListSql, [branchId, from, until, after?.StartsAt, after?.Id, take], Read, cancellationToken);

    public async Task<StaffShift> GetAsync(string shiftId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            $"SELECT {Columns} FROM forge.staff_shifts s JOIN forge.users u ON u.id=s.user_id WHERE s.id=$1", [shiftId], Read, cancellationToken)
            .ConfigureAwait(false))!;

    public async Task<bool> IsActiveStaffAsync(string branchId, string userId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(ActiveStaffSql, [userId, branchId], _ => true, cancellationToken).ConfigureAwait(false);

    public Task InsertAsync(NewShift shift, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(shift);
        return sql.ExecuteAsync(
            InsertSql,
            [shift.Id, shift.BranchId, shift.UserId, shift.StartsAt, shift.EndsAt, shift.Note, shift.CreatedBy, shift.CreatedAt],
            cancellationToken);
    }

    /// <remarks>No row lock: forge_runtime cannot UPDATE staff_shifts, and a lock needs that right.</remarks>
    public Task<ShiftRow?> FindAsync(string branchId, string shiftId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id,user_id,ends_at FROM forge.staff_shifts WHERE id=$1 AND branch_id=$2",
            [shiftId, branchId],
            row => (ShiftRow?)new ShiftRow(row.GetString(0), row.GetString(1), row.GetFieldValue<Instant>(2)),
            cancellationToken);

    public async Task<bool> DeleteAsync(string branchId, string shiftId, CancellationToken cancellationToken) =>
        await sql.ExecuteAsync("DELETE FROM forge.staff_shifts WHERE id=$1 AND branch_id=$2", [shiftId, branchId], cancellationToken).ConfigureAwait(false) == 1;

    private static StaffShift Read(DbDataReader row) => new(
        row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), JsTimestamp.Format(row.GetFieldValue<Instant>(4)),
        JsTimestamp.Format(row.GetFieldValue<Instant>(5)), row.IsDBNull(6) ? null : row.GetString(6), row.GetString(7),
        JsTimestamp.Format(row.GetFieldValue<Instant>(8)));
}
