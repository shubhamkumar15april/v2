using Forge.Application.Abstractions;

namespace Forge.Infrastructure.Security;

/// <inheritdoc cref="IUserSessions"/>
internal sealed class UserSessions(ISqlExecutor sql) : IUserSessions
{
    public async Task EndAllAsync(string userId, string reason, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
                "UPDATE forge.sessions SET revoked_at=now(),revoke_reason=$2::text WHERE user_id=$1::text AND revoked_at IS NULL", [userId, reason], cancellationToken)
            .ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE user_id=$1::text AND consumed_at IS NULL", [userId], cancellationToken)
            .ConfigureAwait(false);
    }

    public Task EndThisAsync(string sessionId, string reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.sessions SET revoked_at=now(),revoke_reason=$2::text WHERE id=$1::text AND revoked_at IS NULL", [sessionId, reason], cancellationToken);

    public async Task<bool> EndAsync(string sessionId, string userId, string reason, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                """
                UPDATE forge.sessions SET revoked_at=coalesce(revoked_at,now()),revoke_reason=coalesce(revoke_reason,$3::text)
                WHERE id=$1::text AND user_id=$2::text RETURNING id
                """,
                [sessionId, userId, reason],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false) is not null;
}
