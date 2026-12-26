using Forge.Application.Abstractions;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Security;

/// <inheritdoc cref="IRecheckGuard"/>
internal sealed class RecheckGuard(IUnitOfWork unitOfWork, ISqlExecutor sql, IAuditWriter audit, IWebSession web) : IRecheckGuard
{
    /// <summary>The lock rule of <c>recordFailedLogin()</c>: the fifth wrong answer in a row locks for 15 minutes.</summary>
    private const string CountFailureSql = """
        UPDATE forge.users SET failed_login_count=CASE WHEN failed_login_count>=4 THEN 0 ELSE failed_login_count+1 END,
          locked_until=CASE WHEN failed_login_count>=4 THEN now()+interval '15 minutes' ELSE locked_until END
        WHERE id=$1 AND (locked_until IS NULL OR locked_until<=now())
        """;

    public async Task RefuseWhileLockedAsync(string userId, CancellationToken cancellationToken)
    {
        if (await IsLockedAsync(userId, cancellationToken).ConfigureAwait(false))
        {
            throw new ForgeProblemException(
                429,
                ProblemCodes.RateLimitExceeded,
                "Too many incorrect attempts. Try again in 15 minutes.",
                new Dictionary<string, string> { ["Retry-After"] = "900" });
        }
    }

    public async Task RecordFailureAsync(AuthenticatedSession actor, string scopeAction, string factor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var locked = await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    await sql.ExecuteAsync(CountFailureSql, [actor.UserId], ct).ConfigureAwait(false);
                    var nowLocked = await IsLockedAsync(actor.UserId, ct).ConfigureAwait(false);
                    if (nowLocked)
                    {
                        await sql.ExecuteAsync(
                                "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='step_up_locked' WHERE id=$1 AND revoked_at IS NULL", [actor.Id], ct)
                            .ConfigureAwait(false);
                    }

                    await audit.WriteAsync(
                            "auth.step_up_failed", "user", actor.UserId,
                            new Dictionary<string, object?> { ["scopeAction"] = scopeAction, ["factor"] = factor, ["locked"] = nowLocked }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return nowLocked;
                },
                cancellationToken)
            .ConfigureAwait(false);
        if (locked)
        {
            web.ForgetCachedSession(actor.Id);
            web.ClearSessionCookie();
        }
    }

    public Task ClearAsync(string userId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.users SET failed_login_count=0 WHERE id=$1 AND failed_login_count<>0", [userId], cancellationToken);

    private async Task<bool> IsLockedAsync(string userId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.users WHERE id=$1 AND locked_until>now()", [userId], _ => 1, cancellationToken)
            .ConfigureAwait(false) == 1;
}
