using System.Security.Cryptography;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Identity.Application;

/// <summary>identity/mfa.ts: TOTP enrolment, turning it off, new recovery codes, the sign-in challenge and the Owner reset.</summary>
public sealed class Mfa(
    IIdentityStore store,
    IIdentityProvider provider,
    IMfaSecrets secrets,
    ISecretHasher hasher,
    SessionIssuer issuer,
    SignInSteps steps,
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IOwnerStepUp stepUp,
    IRoleAssignments assignments,
    IUnitOfWork unitOfWork,
    IAuditWriter audit)
{
    public async Task<MfaSetup> SetupAsync(JsonElement body, CancellationToken ct)
    {
        var session = currentSession.Require();

        // Otherwise an open, unattended session could enrol a stranger's authenticator and shut the owner of the account out.
        await stepUp.VerifyActorAsync(body, "mfa.setup", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
            async tx =>
            {
                var user = await store.LockUserAsync(session.UserId, tx).ConfigureAwait(false) ?? throw Problem.Missing();
                if (user.MfaEnabled)
                {
                    throw Problem.Conflict("MFA is already enabled on this account.");
                }

                var raw = secrets.NewSecret();
                await store.SaveMfaSecretAsync(ForgeId.New("mfa"), user.Id, secrets.Protect(raw, user.Id), tx).ConfigureAwait(false);
                return new MfaSetup(raw, $"otpauth://totp/Forge:{Uri.EscapeDataString(user.Email)}?secret={raw}&issuer=Forge&digits=6&period=30");
            },
            ct).ConfigureAwait(false);
    }

    public async Task<MfaEnabled> VerifyAsync(JsonElement body, CancellationToken ct)
    {
        var session = currentSession.Require();
        await throttle.HitAsync("mfa-verify", session.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var code = Credentials.Text(body, "code");
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var account = await store.LockUserAsync(session.UserId, tx).ConfigureAwait(false) ?? throw Problem.Missing();
                    if (account.MfaEnabled)
                    {
                        throw Problem.Conflict("MFA is already enabled on this account.");
                    }

                    var envelope = await store.UnverifiedMfaSecretAsync(account.Id, tx).ConfigureAwait(false);
                    if (envelope is null || secrets.Match(envelope, account.Id, code) is null)
                    {
                        throw Problem.Invalid("Invalid MFA code.");
                    }

                    var recoveryCodes = NewRecoveryCodes();
                    await store.EnableMfaAsync(account.Id, Hashed(recoveryCodes), tx).ConfigureAwait(false);
                    await audit.WriteAsync("auth.mfa_enabled", "user", account.Id, cancellationToken: tx).ConfigureAwait(false);
                    var issued = await issuer.IssueAsync(
                            account, session.AuthSessionId?.ToString() ?? throw Problem.Unauthenticated(), session.BranchId, tx)
                        .ConfigureAwait(false);
                    return new MfaEnabled(true, recoveryCodes, issued.CsrfToken, issued.ExpiresAt);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>Turns off one's own MFA. This session goes on under a new cookie; every other one ends.</summary>
    public async Task<MfaDisabled> DisableAsync(JsonElement body, CancellationToken ct)
    {
        var session = currentSession.Require();
        if (session.Access.TwoStepRequired)
        {
            throw Problem.Conflict("Your organization asks for two-step sign-in, so it cannot be turned off.", "two-step-required");
        }

        await stepUp.VerifyActorAsync(body, "mfa.disable", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var account = await OwnAccountWithMfaAsync(session.UserId, tx).ConfigureAwait(false);
                    await store.RemoveMfaAsync(account.Id, "mfa_disabled_rotation", tx).ConfigureAwait(false);
                    await audit.WriteAsync("auth.mfa_disabled", "user", account.Id, cancellationToken: tx).ConfigureAwait(false);
                    var issued = await issuer.IssueAsync(
                            account, session.AuthSessionId?.ToString() ?? throw Problem.Unauthenticated(), session.BranchId, tx)
                        .ConfigureAwait(false);
                    return new MfaDisabled(false, issued.CsrfToken, issued.ExpiresAt);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>New recovery codes, for somebody who has used or lost theirs. The old ones stop working.</summary>
    public async Task<MfaRecoveryCodes> ReplaceRecoveryCodesAsync(JsonElement body, CancellationToken ct)
    {
        var session = currentSession.Require();
        await stepUp.VerifyActorAsync(body, "mfa.recovery_codes", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var account = await OwnAccountWithMfaAsync(session.UserId, tx).ConfigureAwait(false);
                    var recoveryCodes = NewRecoveryCodes();
                    await store.ReplaceRecoveryCodesAsync(account.Id, Hashed(recoveryCodes), tx).ConfigureAwait(false);
                    await audit.WriteAsync("auth.mfa_recovery_codes_replaced", "user", account.Id, cancellationToken: tx).ConfigureAwait(false);
                    return new MfaRecoveryCodes(recoveryCodes);
                },
                ct)
            .ConfigureAwait(false);
    }

    public async Task<IssuedSession> ChallengeAsync(JsonElement body, CancellationToken ct)
    {
        Input.RequireObject(body);
        var challengeToken = hasher.Hash(Input.RequiredString(Input.Get(body, "challengeToken"), "challengeToken", 120));
        var attempts = await throttle.HitAsync("mfa-challenge", challengeToken, 5, ThrottleScope.Global, ct).ConfigureAwait(false);
        await throttle.HitAsync("auth", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        var claims = await provider.ClaimsAsync(ct).ConfigureAwait(false) ?? throw Credentials.BadLogin();
        // A wrong code is an outcome, not an exception, inside the transaction: throwing there would roll back its record.
        ChallengeAccount? rejected = null;
        var completed = await unitOfWork.InTransactionAsync<IssuedSession?>(
                async tx =>
                {
                    var found = await store.ChallengeAsync(challengeToken, claims.AuthSessionId, claims.AuthUserId, tx).ConfigureAwait(false)
                        ?? throw Credentials.BadLogin();
                    var account = found.User;
                    var recovery = Credentials.Text(body, "recoveryCode") is { } r && Input.JsTrim(r).Length > 0 ? Input.JsTrim(r) : null;
                    long? matchedStep = null;
                    if (recovery is not null)
                    {
                        if (!await store.UseRecoveryCodeAsync(account.Id, hasher.Hash(recovery.ToUpperInvariant()), tx).ConfigureAwait(false))
                        {
                            rejected = found;
                            return null;
                        }
                    }
                    else
                    {
                        var step = Input.Get(body, "code") is { ValueKind: JsonValueKind.String } c ? secrets.Match(found.SecretEnvelope, account.Id, c.GetString()) : null;
                        if (step is null)
                        {
                            rejected = found;
                            return null;
                        }

                        if (await store.TotpReplayedAsync(account.Id, step.Value, tx).ConfigureAwait(false))
                        {
                            throw Credentials.BadLogin();
                        }

                        matchedStep = step;
                    }

                    await store.ConsumeChallengeAsync(found.ChallengeId, tx).ConfigureAwait(false);
                    await store.ResetFailuresAsync(account.Id, tx).ConfigureAwait(false);
                    await store.TouchLastLoginAsync(account.Id, tx).ConfigureAwait(false);
                    var issued = await issuer.IssueAsync(account, claims.AuthSessionId, null, tx).ConfigureAwait(false);
                    if (await store.FirstBranchAsync(account.Id, tx).ConfigureAwait(false) is { } branch)
                    {
                        var metadata = new Dictionary<string, object?>();
                        if (matchedStep is { } value)
                        {
                            metadata["totpStep"] = value.ToString(System.Globalization.CultureInfo.InvariantCulture);
                        }

                        await audit.WriteAsync(
                                recovery is not null ? "auth.mfa_recovery_used" : "auth.mfa_verified", "user", account.Id, metadata,
                                new AuditActor(account.Id, account.Role, branch), tx)
                            .ConfigureAwait(false);
                    }

                    await steps.RecordSignInAsync(account.Id, "two-step", tx).ConfigureAwait(false);
                    return issued;
                },
                ct)
            .ConfigureAwait(false);
        if (completed is not null)
        {
            return completed;
        }

        if (rejected is not null)
        {
            await RecordFailureAsync(rejected, attempts, ct).ConfigureAwait(false);
        }

        throw Credentials.BadLogin();
    }

    public async Task<MfaReset> ResetAsync(string userId, JsonElement body, CancellationToken ct)
    {
        var actor = currentSession.Require();
        await stepUp.VerifyAsync(body, "user.mfa_reset", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var target = await store.BranchUserAsync(userId, actor.BranchId, tx).ConfigureAwait(false) ?? throw Problem.Missing("User not found.");
                    if (target.Id == actor.UserId)
                    {
                        throw Problem.Forbidden("Ask another Owner to reset your MFA.");
                    }

                    await assignments.NeedManageAsync(target.Id, tx).ConfigureAwait(false);
                    await store.RemoveMfaAsync(target.Id, "mfa_reset", tx).ConfigureAwait(false);
                    await audit.WriteAsync("auth.mfa_reset", "user", target.Id, cancellationToken: tx).ConfigureAwait(false);
                    return new MfaReset(true);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>The signed-in person's account, locked. Refused while MFA is off.</summary>
    private async Task<UserRecord> OwnAccountWithMfaAsync(string userId, CancellationToken tx)
    {
        var account = await store.LockUserAsync(userId, tx).ConfigureAwait(false) ?? throw Problem.Missing();
        return account.MfaEnabled ? account : throw Problem.Conflict("MFA is not enabled on this account.");
    }

    private static List<string> NewRecoveryCodes() => [.. Enumerable.Range(0, 8).Select(_ => RecoveryCode())];

    private List<(string Id, string Hash)> Hashed(IEnumerable<string> codes) => [.. codes.Select(c => (ForgeId.New("mfarc"), hasher.Hash(c)))];

    /// <summary>10 random bytes as upper-case hex in groups of five (<c>XXXXX-XXXXX-XXXXX-XXXXX</c>).</summary>
    private static string RecoveryCode()
    {
        var hex = Convert.ToHexString(RandomNumberGenerator.GetBytes(10));
        return string.Join('-', Enumerable.Range(0, 4).Select(i => hex.Substring(i * 5, 5)));
    }

    /// <summary>
    /// A wrong code counts toward the same account lock as a wrong password; the fifth wrong attempt, or a lock, also
    /// consumes the challenge (<c>recordMfaFailure()</c> in mfa.ts).
    /// </summary>
    private Task<bool> RecordFailureAsync(ChallengeAccount rejected, int attempts, CancellationToken ct) =>
        unitOfWork.InTransactionAsync(
            async tx =>
            {
                await steps.RecordFailedLoginAsync(rejected.User.Id, "code", tx).ConfigureAwait(false);
                if (attempts >= 5)
                {
                    await store.ConsumeChallengeAsync(rejected.ChallengeId, tx).ConfigureAwait(false);
                }

                return true;
            },
            ct);
}
