using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Identity.Application;
using NodaTime;

namespace Forge.Modules.Identity.Infrastructure;

/// <summary>The SQL of features/api-keys.ts (parameters cast explicitly).</summary>
internal sealed class ApiKeyStore(ISqlExecutor sql) : IApiKeyStore
{
    /// <summary>Requests past the daily quota were refused, so they count there and not as served.</summary>
    private const string Select =
        """
        SELECT k.id, k.name, k.key_hint, k.scopes, k.requests_per_minute, k.requests_per_day, k.created_at, k.expires_at, k.revoked_at,
          CASE WHEN k.previous_expires_at>now() THEN k.previous_expires_at END,
          CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.expires_at<=now() THEN 'expired' ELSE 'active' END,
          u.last_used, coalesce(u.today,0)::int, coalesce(u.refused_today,0)::int, coalesce(u.month,0)::int
        FROM forge.api_keys k
        LEFT JOIN LATERAL (
          SELECT max(minute) AS last_used,
            sum(least(requests,k.requests_per_day)) FILTER (WHERE day=d.today) AS today,
            sum(refused+greatest(0,requests-k.requests_per_day)) FILTER (WHERE day=d.today) AS refused_today,
            sum(least(requests,k.requests_per_day)) FILTER (WHERE day>d.today-30) AS month
          FROM forge.api_key_usage, (SELECT (now() AT TIME ZONE 'UTC')::date AS today) d
          WHERE api_key_id=k.id
        ) u ON true
        """;

    public Task LockAsync(string branchId, CancellationToken ct) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext($1::text))", [$"forge-api-keys:{branchId}"], ct);

    public Task<int> CountActiveAsync(string branchId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            "SELECT count(*)::int FROM forge.api_keys WHERE branch_id=$1::text AND revoked_at IS NULL AND expires_at>now()", [branchId], r => r.GetInt32(0), ct);

    public Task<IReadOnlyList<ApiKeyItem>> ListAsync(string branchId, CancellationToken ct) =>
        sql.QueryAsync($"{Select} WHERE k.branch_id=$1::text ORDER BY k.created_at DESC, k.id LIMIT 200", [branchId], Read, ct);

    public Task<ApiKeyItem?> FindAsync(string branchId, string id, CancellationToken ct) =>
        sql.QuerySingleAsync($"{Select} WHERE k.branch_id=$1::text AND k.id=$2::text", [branchId, id], Read, ct);

    public Task InsertAsync(NewApiKey key, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.api_keys (id,branch_id,name,key_hint,secret_hash,scopes,requests_per_minute,requests_per_day,expires_at,created_by,created_at,updated_at)
            VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::text[],$7::int,$8::int,$9::timestamptz,$10::text,$11::timestamptz,$11::timestamptz)
            """,
            [
                key.Id, key.BranchId, key.Name, key.KeyHint, key.SecretHash, key.Scopes.ToArray(), key.RequestsPerMinute, key.RequestsPerDay, key.ExpiresAt, key.CreatedBy,
                key.CreatedAt,
            ],
            ct);

    public Task<(bool Active, bool Revoked)?> LockKeyAsync(string branchId, string id, CancellationToken ct) =>
        sql.QuerySingleAsync<(bool, bool)?>(
            "SELECT revoked_at IS NULL AND expires_at>now(), revoked_at IS NOT NULL FROM forge.api_keys WHERE branch_id=$1::text AND id=$2::text FOR UPDATE",
            [branchId, id],
            r => (r.GetBoolean(0), r.GetBoolean(1)),
            ct);

    public Task RotateAsync(string branchId, string id, string secretHash, string keyHint, int keepOldForHours, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.api_keys SET secret_hash=$3::text, key_hint=$4::text, updated_at=now(),
              previous_secret_hash=CASE WHEN $5::int>0 THEN secret_hash END,
              previous_expires_at=CASE WHEN $5::int>0 THEN now()+make_interval(hours=>$5::int) END
            WHERE branch_id=$1::text AND id=$2::text
            """,
            [branchId, id, secretHash, keyHint, keepOldForHours],
            ct);

    public Task RevokeAsync(string branchId, string id, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.api_keys SET revoked_at=now(), updated_at=now(), previous_secret_hash=NULL, previous_expires_at=NULL
            WHERE branch_id=$1::text AND id=$2::text
            """,
            [branchId, id],
            ct);

    private static ApiKeyItem Read(DbDataReader r) =>
        new(
            r.GetString(0), r.GetString(1), r.GetString(2), r.GetFieldValue<string[]>(3), r.GetInt32(4), r.GetInt32(5), Time(r, 6)!, Time(r, 7)!, Time(r, 8), Time(r, 9),
            r.GetString(10), Time(r, 11), r.GetInt32(12), r.GetInt32(13), r.GetInt32(14));

    private static string? Time(DbDataReader r, int column) => r.IsDBNull(column) ? null : JsTimestamp.Format(r.GetFieldValue<Instant>(column));
}
