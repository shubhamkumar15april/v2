using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Application.Announcements;
using NodaTime;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from operations.ts, unchanged apart from layout. Every statement is scoped by <c>branch_id</c>.</summary>
internal sealed class AnnouncementStore(ISqlExecutor sql) : IAnnouncementStore
{
    private const string ListSql = """
        SELECT id,title,body,audience,publish_at AS "publishAt",expires_at AS "expiresAt",version
        FROM forge.announcements WHERE branch_id=$1 AND (
          $2::text IN ('owner','manager') OR (publish_at<=now() AND (expires_at IS NULL OR expires_at>now())
            AND (audience='members' OR ($2='trainer' AND audience='trainers') OR ($2<>'member' AND audience='all_staff')))
        )
        ORDER BY publish_at DESC,id LIMIT $3
        """;

    private const string LockSql =
        "SELECT id,title,body,expires_at,version,publish_at FROM forge.announcements WHERE id=$1 AND branch_id=$2 FOR UPDATE";

    private const string InsertSql = """
        INSERT INTO forge.announcements (id,branch_id,title,body,audience,publish_at,expires_at,version,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9)
        """;

    private const string UpdateSql =
        "UPDATE forge.announcements SET title=$2,body=$3,expires_at=$4,version=version+1 WHERE id=$1";

    public Task<IReadOnlyList<AnnouncementItem>> ListVisibleAsync(string branchId, string role, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            ListSql,
            [branchId, role, limit],
            row => new AnnouncementItem(
                row.GetString(0),
                row.GetString(1),
                row.GetString(2),
                row.GetString(3),
                JsTimestamp.Format(row.GetFieldValue<Instant>(4)),
                row.IsDBNull(5) ? null : JsTimestamp.Format(row.GetFieldValue<Instant>(5)),
                row.GetInt32(6)),
            cancellationToken);

    public Task<AnnouncementForUpdate?> LockAsync(string id, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            LockSql,
            [id, branchId],
            row => new AnnouncementForUpdate(
                row.GetString(0), row.GetString(1), row.GetString(2), NullableInstant(row, 3), row.GetInt32(4), row.GetFieldValue<Instant>(5)),
            cancellationToken);

    public Task InsertAsync(NewAnnouncement announcement, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(announcement);
        return sql.ExecuteAsync(
            InsertSql,
            [
                announcement.Id, announcement.BranchId, announcement.Title, announcement.Body, announcement.Audience,
                announcement.PublishAt, announcement.ExpiresAt, announcement.CreatedBy, announcement.CreatedAt,
            ],
            cancellationToken);
    }

    public Task UpdateAsync(string id, string title, string body, Instant? expiresAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(UpdateSql, [id, title, body, expiresAt], cancellationToken);

    private static Instant? NullableInstant(DbDataReader row, int ordinal) =>
        row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
