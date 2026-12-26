using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>An API key as its owner sees it. The key itself is never stored, only its hash.</summary>
public sealed record ApiKeyItem(
    string Id, string Name, string KeyHint, IReadOnlyList<string> Scopes, int RequestsPerMinute, int RequestsPerDay, string CreatedAt, string ExpiresAt,
    string? RevokedAt, string? PreviousKeyUntil, string Status, string? LastUsedAt, int RequestsToday, int RefusedToday, int RequestsLast30Days);

public sealed record ApiScope(string Name, string Description);

/// <summary><c>GET /api-keys</c>: the branch's keys and the scopes a key can be given.</summary>
public sealed record ApiKeyList(IReadOnlyList<ApiKeyItem> Items, IReadOnlyList<ApiScope> Scopes);

/// <summary><c>POST /api-keys</c> and <c>POST /api-keys/{id}/rotate</c>. <paramref name="Secret"/> is shown this once.</summary>
public sealed record ApiKeyIssued(ApiKeyItem Key, string Secret);

/// <summary><c>GET /api-keys/current</c>: what the calling key is and may do.</summary>
public sealed record CurrentApiKey(
    string Id, string Name, IReadOnlyList<string> Scopes, int RequestsPerMinute, int RequestsPerDay, int RequestsToday, string BranchId, string BranchName,
    string Currency, string TimeZone, string ExpiresAt);

public sealed record NewApiKey(
    string Id, string BranchId, string Name, string KeyHint, string SecretHash, IReadOnlyList<string> Scopes, int RequestsPerMinute, int RequestsPerDay,
    Instant ExpiresAt, string CreatedBy, Instant CreatedAt);

/// <summary>The SQL of features/api-keys.ts.</summary>
public interface IApiKeyStore
{
    Task LockAsync(string branchId, CancellationToken ct);

    Task<int> CountActiveAsync(string branchId, CancellationToken ct);

    Task<IReadOnlyList<ApiKeyItem>> ListAsync(string branchId, CancellationToken ct);

    Task<ApiKeyItem?> FindAsync(string branchId, string id, CancellationToken ct);

    Task InsertAsync(NewApiKey key, CancellationToken ct);

    /// <summary>Locks the key; null when the branch has no such key.</summary>
    Task<(bool Active, bool Revoked)?> LockKeyAsync(string branchId, string id, CancellationToken ct);

    Task RotateAsync(string branchId, string id, string secretHash, string keyHint, int keepOldForHours, CancellationToken ct);

    Task RevokeAsync(string branchId, string id, CancellationToken ct);
}
