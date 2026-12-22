using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Media.Application;
using NodaTime;

namespace Forge.Modules.Media.Infrastructure;

/// <summary>SQL for <c>forge.media_libraries</c> and <c>forge.media_videos</c>; every lookup is branch-scoped.</summary>
internal sealed class MediaStore(ISqlExecutor sql) : IMediaStore
{
    private const string LibraryColumns =
        "branch_id, library_id, cdn_hostname, api_key_ciphertext, api_key_mask, token_key_ciphertext, token_key_mask, collection_id, enabled, version, updated_at";

    private const string VideoColumns =
        "id, branch_id, bunny_video_id, title, kind, visibility, status, duration_seconds, thumbnail_url, created_at, updated_at";

    public Task<MediaLibraryRow?> LibraryAsync(string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {LibraryColumns} FROM forge.media_libraries WHERE branch_id=$1" + (forUpdate ? " FOR UPDATE" : string.Empty),
            [branchId],
            Library,
            cancellationToken);

    public async Task<bool> HasWebhookTokenAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT 1 FROM forge.media_libraries WHERE branch_id=$1 AND webhook_token_hash IS NOT NULL", [branchId], _ => true, cancellationToken)
            .ConfigureAwait(false);

    public Task<MediaLibraryRow?> LibraryByWebhookAsync(string webhookTokenHash, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {LibraryColumns} FROM forge.media_libraries WHERE webhook_token_hash=$1", [webhookTokenHash], Library, cancellationToken);

    public async Task<MediaLibraryRow> UpsertLibraryAsync(MediaLibraryWrite write, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            $"""
            INSERT INTO forge.media_libraries
              (branch_id, library_id, cdn_hostname, api_key_ciphertext, api_key_mask, token_key_ciphertext, token_key_mask,
               collection_id, webhook_token_hash, enabled, version, updated_by, updated_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::int, $12, now(), now())
            ON CONFLICT (branch_id) DO UPDATE SET
              library_id = excluded.library_id,
              cdn_hostname = excluded.cdn_hostname,
              api_key_ciphertext = excluded.api_key_ciphertext,
              api_key_mask = excluded.api_key_mask,
              token_key_ciphertext = excluded.token_key_ciphertext,
              token_key_mask = excluded.token_key_mask,
              collection_id = excluded.collection_id,
              webhook_token_hash = coalesce(excluded.webhook_token_hash, media_libraries.webhook_token_hash),
              enabled = excluded.enabled,
              version = excluded.version,
              updated_by = excluded.updated_by,
              updated_at = now()
            RETURNING {LibraryColumns}
            """,
            [
                write.BranchId, write.LibraryId, write.CdnHostname, write.ApiKeyCiphertext, write.ApiKeyMask, write.TokenKeyCiphertext,
                write.TokenKeyMask, write.CollectionId, write.WebhookTokenHash, write.Enabled, write.Version, write.UpdatedBy,
            ],
            Library,
            cancellationToken).ConfigureAwait(false))!;

    public Task SetCollectionAsync(string branchId, string collectionId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.media_libraries SET collection_id=$2 WHERE branch_id=$1", [branchId, collectionId], cancellationToken);

    public Task<IReadOnlyList<MediaVideoRow>> VideosAsync(string branchId, string? kind, bool membersOnly, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT {VideoColumns} FROM forge.media_videos
            WHERE branch_id=$1 AND ($2::text IS NULL OR kind=$2)
              AND (NOT $3 OR (visibility='members' AND status='ready'))
            ORDER BY created_at DESC, id DESC
            LIMIT $4
            """,
            [branchId, kind, membersOnly, limit],
            Video,
            cancellationToken);

    public Task<MediaVideoRow?> VideoAsync(string branchId, string id, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync($"SELECT {VideoColumns} FROM forge.media_videos WHERE id=$1 AND branch_id=$2", [id, branchId], Video, cancellationToken);

    public Task<MediaVideoRow?> VideoByBunnyIdAsync(string branchId, string bunnyVideoId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {VideoColumns} FROM forge.media_videos WHERE branch_id=$1 AND bunny_video_id=$2", [branchId, bunnyVideoId], Video, cancellationToken);

    public async Task<MediaVideoRow> InsertVideoAsync(
        string id, string branchId, string bunnyVideoId, string title, string kind, string visibility, string createdBy, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            $"""
            INSERT INTO forge.media_videos (id, branch_id, bunny_video_id, title, kind, visibility, status, created_by, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, 'created', $7, now(), now())
            RETURNING {VideoColumns}
            """,
            [id, branchId, bunnyVideoId, title, kind, visibility, createdBy],
            Video,
            cancellationToken).ConfigureAwait(false))!;

    public Task<MediaVideoRow?> UpdateVideoStatusAsync(string id, string status, int? durationSeconds, string? thumbnailUrl, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"""
            UPDATE forge.media_videos
            SET status=$2, duration_seconds=$3, thumbnail_url=$4, version=version+1, updated_at=now()
            WHERE id=$1
            RETURNING {VideoColumns}
            """,
            [id, status, durationSeconds, thumbnailUrl],
            Video,
            cancellationToken);

    public Task DeleteVideoAsync(string branchId, string id, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("DELETE FROM forge.media_videos WHERE id=$1 AND branch_id=$2", [id, branchId], cancellationToken);

    public async Task<bool> HasActiveMembershipAsync(string branchId, string memberId, string day, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            SELECT 1 FROM forge.memberships
            WHERE branch_id=$1 AND member_id=$2 AND status='active' AND start_date <= $3::date AND end_date >= $3::date
            LIMIT 1
            """,
            [branchId, memberId, day],
            _ => true,
            cancellationToken).ConfigureAwait(false);

    private static MediaLibraryRow Library(DbDataReader row) =>
        new(
            row.GetString(0), row.GetString(1), Text(row, 2), row.GetString(3), row.GetString(4), row.GetString(5), row.GetString(6),
            Text(row, 7), row.GetBoolean(8), row.GetInt32(9), row.GetFieldValue<Instant>(10));

    private static MediaVideoRow Video(DbDataReader row) =>
        new(
            row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetString(5), row.GetString(6),
            row.IsDBNull(7) ? null : row.GetInt32(7), Text(row, 8), row.GetFieldValue<Instant>(9), row.GetFieldValue<Instant>(10));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
