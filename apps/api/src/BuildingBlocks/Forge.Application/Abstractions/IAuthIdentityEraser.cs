namespace Forge.Application.Abstractions;

/// <summary>
/// Removes a Supabase Auth identity (<c>authAdmin().deleteUser()</c>) during coexistence, for portal accounts of
/// anonymized or deleted members. Returns true when the identity is gone (deleted now or already missing) and false
/// when the identity service is unavailable or not configured, so the caller can answer 503 and keep the
/// <c>auth_erasure_tasks</c> row for a retry.
/// </summary>
public interface IAuthIdentityEraser
{
    Task<bool> DeleteUserAsync(string authUserId, CancellationToken cancellationToken);
}
