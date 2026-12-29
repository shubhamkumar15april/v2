using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Identity.Application;

/// <summary>
/// <c>FORGE_EMAIL_CODES=on</c>: this installation has a mail server set up in Supabase, so codes sent by email arrive.
/// Off, the operations answer 503 <c>email-codes-off</c>.
/// </summary>
public sealed record EmailCodeSetting(bool On)
{
    public const string Name = "FORGE_EMAIL_CODES";

    public static EmailCodeSetting Parse(string? value) => new(string.Equals(value?.Trim(), "on", StringComparison.OrdinalIgnoreCase));
}

/// <summary>
/// Codes sent to an email address by Supabase Auth: to sign in, to choose a new password, and to prove an address
/// (identity/email-codes.ts). Supabase makes, expires and spends them; Forge adds its throttles, its account lock and
/// its own answers.
/// </summary>
public sealed partial class EmailCodes(
    EmailCodeSetting setting,
    IIdentityStore store,
    IIdentityProvider provider,
    SignInSteps steps,
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IRecheckGuard recheck,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    ILogger<EmailCodes> logger)
{
    /// <summary>
    /// <c>POST /auth/otp</c> and <c>/auth/recovery</c>: the same answer, as fast, whoever asks. Whether there was an
    /// account is only looked up after it, by <see cref="SendAsync"/>.
    /// </summary>
    public async Task<string> AcceptRequestAsync(JsonElement body, EmailCodeUse use, CancellationToken ct)
    {
        Need();
        var email = Credentials.NormalizedEmail(Input.Get(Input.RequireObject(body), "email"));
        await throttle.HitAsync("auth-ip", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        await throttle.HitAsync($"code-{Purpose(use)}", email, 3, ThrottleScope.Global, ct).ConfigureAwait(false);
        return email;
    }

    /// <summary>The rest of a request for a code; it runs after the answer has left and never fails it.</summary>
    public async Task SendAsync(string email, EmailCodeUse use, CancellationToken ct)
    {
        try
        {
            if (await store.CodeUserAsync(email, use == EmailCodeUse.SignIn, ct).ConfigureAwait(false) is null)
            {
                return;
            }

            if (await provider.SendCodeAsync(email, use, ct).ConfigureAwait(false) is var outcome && outcome != ProviderOutcome.Ok)
            {
                LogNotSent(logger, Purpose(use), outcome, null);
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            LogNotSent(logger, Purpose(use), ProviderOutcome.Unavailable, exception);
        }
    }

    /// <summary><c>POST /auth/otp/verify</c>.</summary>
    public async Task<LoginResult> SignInAsync(JsonElement body, CancellationToken ct)
    {
        var (email, code, account) = await CodeRequestAsync(body, EmailCodeUse.SignIn, ct).ConfigureAwait(false);
        if (account is not null && !Roles.IsKnown(account.Role))
        {
            throw Credentials.BadLogin();
        }

        if (account is null)
        {
            await provider.BurnCodeAsync(email, code, EmailCodeUse.SignIn, ct).ConfigureAwait(false);
            throw BadCode();
        }

        var signIn = await provider.SignInWithCodeAsync(email, code, ct).ConfigureAwait(false);
        await RefuseWrongCodeAsync(account, signIn.Outcome, signIn.AuthUserId, ct).ConfigureAwait(false);
        return await steps.CompleteAsync(account, signIn, "email-code", ct).ConfigureAwait(false);
    }

    /// <summary>
    /// <c>POST /auth/recovery/confirm</c>: a new password by email code. It signs nobody in: the sign-in that follows
    /// still asks for the MFA code.
    /// </summary>
    public async Task<PasswordRecovered> RecoverAsync(JsonElement body, CancellationToken ct)
    {
        var (email, code, account) = await CodeRequestAsync(body, EmailCodeUse.Recovery, ct).ConfigureAwait(false);
        // Before the code is spent, so that a password that is too short does not cost a new email.
        var newPassword = PasswordPolicy.Validate(Credentials.Text(body, "newPassword"), email);
        if (account is null)
        {
            await provider.BurnCodeAsync(email, code, EmailCodeUse.Recovery, ct).ConfigureAwait(false);
            throw BadCode();
        }

        var check = await provider.CheckCodeAsync(email, code, EmailCodeUse.Recovery, ct).ConfigureAwait(false);
        await RefuseWrongCodeAsync(account, check.Outcome, check.AuthUserId, ct).ConfigureAwait(false);
        await steps.ReplacePasswordAsync(
                account.Id,
                account.AuthUserId,
                newPassword,
                async tx =>
                {
                    if (await store.LockUserAsync(account.Id, tx).ConfigureAwait(false) is not { Status: "active" })
                    {
                        throw BadCode();
                    }
                },
                async tx =>
                {
                    await store.ProveEmailAsync(account.Id, again: false, tx).ConfigureAwait(false);
                    if (await store.FirstBranchAsync(account.Id, tx).ConfigureAwait(false) is { } place)
                    {
                        await audit.WriteAsync("user.password_recovered", "user", account.Id, null, new AuditActor(account.Id, account.Role, place), tx)
                            .ConfigureAwait(false);
                    }
                },
                ct)
            .ConfigureAwait(false);
        await provider.EndSessionAsync(check.AccessToken!, everywhere: true, ct).ConfigureAwait(false);
        return new PasswordRecovered(true);
    }

    /// <summary><c>POST /me/email-verification</c>. The person is signed in, so a failure can be told as it is.</summary>
    public async Task<EmailCodeRequested> RequestVerificationAsync(CancellationToken ct)
    {
        Need();
        var session = currentSession.Require();
        await throttle.HitAsync("email-verify", session.UserId, 2, ThrottleScope.Global, ct).ConfigureAwait(false);
        await SendProofAsync(provider, session.Email, ct).ConfigureAwait(false);
        return new EmailCodeRequested(true);
    }

    /// <summary>Sends a code that proves an address, for a request that may be told whether it worked.</summary>
    internal static async Task SendProofAsync(IIdentityProvider provider, string email, CancellationToken ct)
    {
        switch (await provider.SendCodeAsync(email, EmailCodeUse.SignIn, ct).ConfigureAwait(false))
        {
            case ProviderOutcome.Ok:
                return;
            case ProviderOutcome.RateLimited:
                throw new ForgeProblemException(429, ProblemCodes.RateLimitExceeded, "Wait a minute before asking for another code.");
            default:
                throw new ForgeProblemException(503, "email-unavailable", "The email could not be sent. Try again later.");
        }
    }

    /// <summary><c>POST /me/email-verification/confirm</c>.</summary>
    public async Task<EmailVerified> ConfirmVerificationAsync(JsonElement body, CancellationToken ct)
    {
        Need();
        var session = currentSession.Require();
        var code = CodeOf(body);
        await throttle.HitAsync("email-verify-check", session.UserId, 5, ThrottleScope.Global, ct).ConfigureAwait(false);
        await recheck.RefuseWhileLockedAsync(session.UserId, ct).ConfigureAwait(false);
        var check = await provider.CheckCodeAsync(session.Email, code, EmailCodeUse.SignIn, ct).ConfigureAwait(false);
        if (check.Outcome is ProviderOutcome.RateLimited or ProviderOutcome.Unavailable)
        {
            throw Credentials.Unavailable();
        }

        if (check.Outcome != ProviderOutcome.Ok || !string.Equals(check.AuthUserId, session.AuthUserId?.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            await recheck.RecordFailureAsync(session, "email.verify", "code", ct).ConfigureAwait(false);
            throw new ForgeProblemException(403, "invalid-code", WrongCode);
        }

        // The code also opened a session at the provider, which nobody needs.
        await provider.EndSessionAsync(check.AccessToken!, everywhere: false, ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var at = await store.ProveEmailAsync(session.UserId, again: true, tx).ConfigureAwait(false);
                    await audit.WriteAsync("user.email_verified", "user", session.UserId, cancellationToken: tx).ConfigureAwait(false);
                    return new EmailVerified(at);
                },
                ct)
            .ConfigureAwait(false);
    }

    private const string WrongCode = "That code is wrong or has expired. Ask for a new one.";

    internal static ForgeProblemException BadCode() => new(401, "invalid-code", WrongCode);

    private static string Purpose(EmailCodeUse use) => use == EmailCodeUse.SignIn ? "sign-in" : "recovery";

    internal static string CodeOf(JsonElement body)
    {
        var code = Whitespace().Replace(Credentials.Text(Input.RequireObject(body), "code") ?? string.Empty, string.Empty);
        return CodePattern().IsMatch(code) ? code : throw Problem.Invalid("Enter the code from the email.");
    }

    private void Need()
    {
        if (!setting.On)
        {
            throw new ForgeProblemException(503, "email-codes-off", "Email codes are not set up. Ask your gym's Owner to help you sign in.");
        }
    }

    private async Task<(string Email, string Code, UserRecord? Account)> CodeRequestAsync(JsonElement body, EmailCodeUse use, CancellationToken ct)
    {
        Need();
        var email = Credentials.NormalizedEmail(Input.Get(Input.RequireObject(body), "email"));
        var code = CodeOf(body);
        await throttle.HitAsync("auth-ip", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        await throttle.HitAsync($"code-check-{Purpose(use)}", email, 5, ThrottleScope.Global, ct).ConfigureAwait(false);
        return (email, code, await store.CodeUserAsync(email, use == EmailCodeUse.SignIn, ct).ConfigureAwait(false));
    }

    private async Task RefuseWrongCodeAsync(UserRecord account, ProviderOutcome outcome, string? authUserId, CancellationToken ct)
    {
        switch (outcome)
        {
            case ProviderOutcome.RateLimited:
                throw new ForgeProblemException(429, ProblemCodes.RateLimitExceeded, "Try again shortly.");
            case ProviderOutcome.Unavailable:
                throw Credentials.Unavailable();
            case ProviderOutcome.Ok when string.Equals(authUserId, account.AuthUserId, StringComparison.OrdinalIgnoreCase):
                return;
        }

        await steps.RecordFailedLoginAsync(account.Id, "email-code", ct).ConfigureAwait(false);
        throw BadCode();
    }

    [GeneratedRegex(@"\s")]
    private static partial Regex Whitespace();

    [GeneratedRegex(@"^[0-9]{6,10}\z")]
    private static partial Regex CodePattern();

    [LoggerMessage(Level = LogLevel.Error, Message = "Email code not sent ({Purpose}): {Outcome}")]
    private static partial void LogNotSent(ILogger logger, string purpose, ProviderOutcome outcome, Exception? exception);
}
