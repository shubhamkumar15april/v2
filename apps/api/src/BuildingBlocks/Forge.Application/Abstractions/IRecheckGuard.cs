using Forge.SharedKernel.Identity;

namespace Forge.Application.Abstractions;

/// <summary>
/// The account lock for password re-checks inside a session (<c>refuseWhileLocked()</c>, <c>recordFailedRecheck()</c> and
/// <c>clearFailedRechecks()</c> in identity/credentials.ts). A wrong password or code counts toward the same 15-minute lock
/// as a failed sign-in, and the attempt that locks the account also ends the session, so a stolen session cannot be used
/// to guess the password.
/// </summary>
public interface IRecheckGuard
{
    /// <summary>429 <c>rate-limit-exceeded</c> while the account is locked.</summary>
    Task RefuseWhileLockedAsync(string userId, CancellationToken cancellationToken);

    /// <summary>
    /// Counts a wrong answer and writes <c>auth.step_up_failed</c> in its own transaction. Call it outside any transaction
    /// that is about to fail. <paramref name="factor"/> is <c>password</c> or <c>code</c>.
    /// </summary>
    Task RecordFailureAsync(AuthenticatedSession actor, string scopeAction, string factor, CancellationToken cancellationToken);

    /// <summary>A correct re-check clears earlier typing mistakes, as a successful sign-in does.</summary>
    Task ClearAsync(string userId, CancellationToken cancellationToken);
}
