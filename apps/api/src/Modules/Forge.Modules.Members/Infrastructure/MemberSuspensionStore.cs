using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Members.Application.Suspensions;
using NodaTime;

namespace Forge.Modules.Members.Infrastructure;

/// <summary>SQL from frontdesk.ts and services/suspensions.ts.</summary>
internal sealed class MemberSuspensionStore(ISqlExecutor sql) : IMemberSuspensionStore
{
    private const string ListSql = """
        SELECT id,reason,suspended_at,suspended_by,lifted_at,lifted_by,lift_note
        FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 ORDER BY suspended_at DESC,id LIMIT 50
        """;

    private const string InsertSql = """
        INSERT INTO forge.member_suspensions (id,branch_id,member_id,reason,suspended_at,suspended_by)
        VALUES ($1,$2,$3,$4,$5,$6)
        """;

    public Task<IReadOnlyList<MemberSuspensionItem>> ListAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            ListSql,
            [branchId, memberId],
            row => new MemberSuspensionItem(
                row.GetString(0), row.GetString(1), JsTimestamp.Format(row.GetFieldValue<Instant>(2)), row.GetString(3),
                row.IsDBNull(4) ? null : JsTimestamp.Format(row.GetFieldValue<Instant>(4)), Text(row, 5), Text(row, 6)),
            cancellationToken);

    public Task<string?> OpenAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 AND lifted_at IS NULL",
            [branchId, memberId],
            row => (string?)row.GetString(0),
            cancellationToken);

    public Task InsertAsync(NewSuspension suspension, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(suspension);
        return sql.ExecuteAsync(
            InsertSql,
            [suspension.Id, suspension.BranchId, suspension.MemberId, suspension.Reason, suspension.SuspendedAt, suspension.SuspendedBy],
            cancellationToken);
    }

    public Task LiftAsync(string suspensionId, Instant liftedAt, string liftedBy, string? note, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.member_suspensions SET lifted_at=$2,lifted_by=$3,lift_note=$4 WHERE id=$1 AND lifted_at IS NULL",
            [suspensionId, liftedAt, liftedBy, note],
            cancellationToken);

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
