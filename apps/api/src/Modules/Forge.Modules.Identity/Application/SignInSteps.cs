using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>What the ways to sign in, and to choose a new password, have in common (identity/sign-in.ts).</summary>
public sealed class SignInSteps(
    IIdentityStore store,
    IUserSessions sessions,
    IIdentityProvider provider,
    IWebSession web,
    ISecretHasher secrets,
    SessionIssuer issuer,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    /// <summary>The last part of every sign-in, by password or by email code: the MFA challenge, or the session.</summary>
    public async Task<LoginResult> CompleteAsync(UserRecord account, ProviderSignIn signIn, string method, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(account);
        ArgumentNullException.ThrowIfNull(signIn);
        var authSessionId = signIn.AuthSessionId ?? throw Credentials.Unavailable("Supabase did not provide a verified session.");
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var current = await store.LockLoginUserAsync(account.Id, account.AuthUserId!, tx).ConfigureAwait(false) ?? throw Credentials.BadLogin();
                    var version = signIn.PasswordChange;
                    if (current.AuthChangePending && current.AuthSelfChange is { } selfChange)
                    {
                        var completed = version == selfChange;
                        if (!completed && version != current.AuthPasswordVersion)
                        {
                            throw Credentials.BadLogin();
                        }

                        await store.FinishSelfChangeAsync(current.Id, completed, selfChange, tx).ConfigureAwait(false);
                        if (completed)
                        {
                            current = current with { MustChangePassword = false };
                            if (await store.FirstBranchAsync(current.Id, tx).ConfigureAwait(false) is { } assignment)
                            {
                                await audit.WriteAsync("user.password_changed", "user", current.Id, null, new AuditActor(current.Id, current.Role, assignment), tx)
                                    .ConfigureAwait(false);
                            }
                        }
                    }
                    else if (version != current.AuthPasswordVersion)
                    {
                        throw Credentials.BadLogin();
                    }

                    RefuseExpiredTemporaryPassword(current);

                    // With MFA on, the password is only half of the sign-in: the counter resets when the challenge succeeds,
                    // so wrong codes keep counting toward the account lock across new challenges.
                    if (!current.MfaEnabled)
                    {
                        await store.ResetFailuresAsync(current.Id, tx).ConfigureAwait(false);
                    }

                    if (web.PresentedToken is { Length: > 0 } previous)
                    {
                        await sessions.EndThisAsync(secrets.Hash(previous), "login_rotation", tx).ConfigureAwait(false);
                    }

                    if (current.MfaEnabled)
                    {
                        var challenge = secrets.NewToken();
                        await store.InsertChallengeAsync(ForgeId.New("mfac"), current.Id, secrets.Hash(challenge), authSessionId, tx).ConfigureAwait(false);
                        web.ClearSessionCookie();
                        return new LoginResult(true, challenge, null, false, null, web.RefreshCsrf(rotate: true));
                    }

                    await store.TouchLastLoginAsync(current.Id, tx).ConfigureAwait(false);
                    var issued = await issuer.IssueAsync(current, authSessionId, null, tx).ConfigureAwait(false);
                    await RecordSignInAsync(current.Id, method, tx).ConfigureAwait(false);
                    return new LoginResult(false, null, issued.User, issued.MustChangePassword, issued.ExpiresAt, issued.CsrfToken);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>One line in the sign-in history (My Account, and the audit log of the branch): password, email-code or two-step.</summary>
    public async Task RecordSignInAsync(string userId, string method, CancellationToken ct)
    {
        if (await store.AccountActorAsync(userId, ct).ConfigureAwait(false) is { } actor)
        {
            await audit.WriteAsync(AccountEvents.SignedIn, "user", userId, new Dictionary<string, object?> { ["method"] = method }, actor, ct).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// A wrong password or code at sign-in: the fifth in a row locks the account for 15 minutes. Nobody proved to be this
    /// person, so the row does not say that they did it.
    /// </summary>
    public Task RecordFailedLoginAsync(string userId, string factor, CancellationToken ct) =>
        unitOfWork.InTransactionAsync(
            async tx =>
            {
                var locked = await store.RecordFailedLoginAsync(userId, tx).ConfigureAwait(false);
                if (await store.AccountActorAsync(userId, tx).ConfigureAwait(false) is { } actor)
                {
                    await audit.WriteAsync(
                            AccountEvents.SignInFailed, "user", userId, new Dictionary<string, object?> { ["factor"] = factor, ["locked"] = locked },
                            AuditActor.System(actor.BranchId), tx)
                        .ConfigureAwait(false);
                }

                return locked;
            },
            ct);

    /// <summary>
    /// Replaces a password at the provider and in Forge. It stays "pending" in between, so an interrupted change is
    /// finished or dropped by the next sign-in, and every session ends (AC-028).
    /// </summary>
    public async Task ReplacePasswordAsync(
        string userId, string? authUserId, string newPassword, Func<CancellationToken, Task> before, Func<CancellationToken, Task> after, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(before);
        ArgumentNullException.ThrowIfNull(after);
        var operation = ForgeId.New("pw");
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await before(tx).ConfigureAwait(false);
                    await store.BeginSelfChangeAsync(userId, operation, tx).ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
        var updated = await provider.SetPasswordAsync(authUserId ?? string.Empty, newPassword, operation, ct).ConfigureAwait(false);
        if (updated != ProviderOutcome.Ok)
        {
            // The change stays pending, so this session can no longer be used: sign in again to finish or retry.
            web.ClearSessionCookie();
            throw updated == ProviderOutcome.Rejected ? Problem.Invalid("Supabase rejected the new password.") : Credentials.Unavailable();
        }

        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    if (!await store.SelfChangePendingAsync(userId, operation, tx).ConfigureAwait(false))
                    {
                        web.ClearSessionCookie();
                        throw Problem.Conflict("The password change state changed. Sign in again to continue.");
                    }

                    await store.CompleteSelfChangeAsync(userId, operation, tx).ConfigureAwait(false);
                    await after(tx).ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>Call only once the password proved right: before that, the answer would tell a stranger the account exists.</summary>
    public void RefuseExpiredTemporaryPassword(UserRecord? user)
    {
        if (user is { MustChangePassword: true, TemporaryPasswordExpiresAt: { } deadline } && deadline <= clock.GetCurrentInstant())
        {
            throw new ForgeProblemException(
                403, ProblemCodes.TemporaryPasswordExpired, "This temporary password has expired. Ask your gym to reset your password.");
        }
    }
}
