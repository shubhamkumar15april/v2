using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>Credential helpers of identity/credentials.ts.</summary>
public static partial class Credentials
{
    /// <summary><c>badLogin()</c>.</summary>
    public static ForgeProblemException BadLogin() =>
        new(401, ProblemCodes.InvalidCredentials, "Invalid email, password, or MFA code.");

    public static ForgeProblemException Unavailable(string detail = "Supabase Auth is temporarily unavailable.") =>
        new(503, ProblemCodes.AuthUnavailable, detail);

    /// <summary><c>normalizedEmail()</c>.</summary>
    public static string NormalizedEmail(JsonElement? value)
    {
        var email = Input.RequiredString(value, "email").ToLowerInvariant();
        return EmailPattern().IsMatch(email) ? email : throw Problem.Invalid("Enter a valid email address.");
    }

    /// <summary><c>`Tmp!${token().slice(0, 16)}`</c>.</summary>
    public static string TemporaryPassword(ISecretHasher secrets)
    {
        ArgumentNullException.ThrowIfNull(secrets);
        return $"Tmp!{secrets.NewToken()[..16]}";
    }

    /// <summary>The string value of a JSON property, or null when it is not a string.</summary>
    public static string? Text(JsonElement input, string property) =>
        Input.Get(input, property) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
    private static partial Regex EmailPattern();
}

/// <summary><c>issue()</c> of identity/session.ts: a new <c>forge_session</c> row, cookie and rotated CSRF token.</summary>
public sealed class SessionIssuer(IIdentityStore store, IWebSession web, ISecretHasher secrets, IClock clock)
{
    public static SessionUser UserOf(string id, string displayName, string role) => new(id, displayName, role, Roles.PermissionsFor(role));

    public async Task<IssuedSession> IssueAsync(UserRecord user, string authSessionId, string? preferredBranch, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(user);
        var branchId = await store.SessionBranchAsync(user.Id, preferredBranch, ct).ConfigureAwait(false)
            ?? throw Problem.Forbidden("This account has no branch assignment.");
        var raw = secrets.NewToken();
        var createdAt = clock.GetCurrentInstant();
        var expiresAt = createdAt + Duration.FromTimeSpan(web.AbsoluteLifetime);
        var idle = createdAt + Duration.FromTimeSpan(web.IdleLifetime);
        var agent = web.UserAgent;
        await store.InsertSessionAsync(
                new NewSession(
                    secrets.Hash(raw), user.Id, branchId, authSessionId, createdAt, expiresAt, idle < expiresAt ? idle : expiresAt, agent.Length > 180 ? agent[..180] : agent),
                ct)
            .ConfigureAwait(false);
        web.SetSessionCookie(raw);
        var csrf = web.RefreshCsrf(rotate: true);
        return new IssuedSession(UserOf(user.Id, user.DisplayName, user.Role), user.MustChangePassword, JsTimestamp.Format(expiresAt), csrf);
    }
}

/// <summary>identity/routes.ts and the session half of session.ts: setup, session, sign-in, sign-out, password change, branch switch.</summary>
public sealed class Sessions(
    IIdentityStore store,
    IIdentityProvider provider,
    IWebSession web,
    ISecretHasher secrets,
    SessionIssuer issuer,
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IRecheckGuard recheck,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    /// <summary>Same value as <c>defaultPolicies</c> in features/branches.ts (and Organization's BranchPolicies).</summary>
    public const string DefaultPoliciesJson =
        """{"maxFreezeDays":30,"graceDays":0,"duplicateCheckInMinutes":60,"renewalWindowDays":14,"bookingWindowDays":14}""";

    /// <summary><c>GET /session</c> (also refreshes the CSRF cookie).</summary>
    public async Task<SessionState> CurrentAsync(CancellationToken ct)
    {
        var csrf = web.RefreshCsrf(rotate: false);
        var s = currentSession.Session;
        // A signed-in user proves the first branch exists, so only a signed-out visitor costs that query.
        var initialized = s is not null || await store.AnyBranchAsync(ct).ConfigureAwait(false);
        var mfa = s is null ? null : await store.MfaStatusAsync(s.UserId, ct).ConfigureAwait(false);
        return new SessionState(
            initialized, s is not null, s is null ? null : SessionIssuer.UserOf(s.UserId, s.DisplayName, s.Role), s?.BranchId, s?.BranchName,
            s?.BranchCurrency, s?.BranchTimeZone, s?.BranchClosed ?? false,
            s is null ? null : JsTimestamp.Format(s.ExpiresAt), csrf, s?.MustChangePassword ?? false, mfa);
    }

    /// <summary><c>POST /setup</c>: the first branch and Owner, with a one-time setup token.</summary>
    public async Task<SetupCompleted> SetupAsync(JsonElement body, CancellationToken ct)
    {
        await throttle.HitAsync("setup", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var branch = Input.RequireObject(Input.Get(body, "branch") ?? default);
        var owner = Input.RequireObject(Input.Get(body, "owner") ?? default);
        var email = Credentials.NormalizedEmail(Input.Get(owner, "email"));
        var displayName = Input.RequiredString(Input.Get(owner, "displayName"), "displayName");
        var password = PasswordPolicy.Validate(Credentials.Text(owner, "password"));
        var branchName = Input.RequiredString(Input.Get(branch, "name"), "name", 120);
        var zone = Input.RequiredString(Input.Get(branch, "timeZone"), "timeZone", 100);
        if (!DateTimeZoneProviders.Tzdb.Ids.Any(id => string.Equals(id, zone, StringComparison.OrdinalIgnoreCase)))
        {
            throw Problem.Invalid("Unknown IANA time zone.");
        }

        var country = Input.RequiredString(Input.Get(branch, "defaultCountryCode"), "defaultCountryCode", 6);
        if (!Regex.IsMatch(country, @"^\+?[0-9]{1,4}\z"))
        {
            throw Problem.Invalid("Invalid default country code.");
        }

        var rawCurrency = Credentials.Text(branch, "currency") is { } c && Input.JsTrim(c).Length > 0 ? Input.JsTrim(c) : "INR";
        var currency = rawCurrency.ToUpperInvariant();
        if (!Regex.IsMatch(currency, "^[A-Z]{3}$"))
        {
            throw Problem.Invalid("Invalid currency.");
        }

        var month = Input.Get(branch, "financialYearStartMonth");
        if (month is not { ValueKind: JsonValueKind.Number } m || !m.TryGetDouble(out var monthValue) || monthValue != Math.Floor(monthValue) || monthValue < 1 || monthValue > 12)
        {
            throw Problem.Invalid("Invalid financial year start month.");
        }

        var setupHash = secrets.Hash(Input.RequiredString(Input.Get(body, "setupToken"), "setupToken", 120));
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.LockAsync("forge-initial-setup", tx).ConfigureAwait(false);
                    if (await store.AnyBranchAsync(tx).ConfigureAwait(false))
                    {
                        throw Problem.Conflict("Forge is already initialized.", "setup-complete");
                    }

                    var tokenId = await store.SetupTokenAsync(setupHash, tx).ConfigureAwait(false)
                        ?? throw new ForgeProblemException(403, "invalid-setup-token", "Invalid or expired setup token.");
                    var authUserId = await provider.ProvisionAsync(email, password, secrets.Sign($"initial-owner:{email}"), tx).ConfigureAwait(false);
                    var branchId = ForgeId.New("br");
                    var userId = ForgeId.New("usr");
                    var now = clock.GetCurrentInstant();
                    await store.InsertBranchAsync(new NewBranch(branchId, branchName, zone, currency, country, (int)monthValue, now), tx).ConfigureAwait(false);
                    await store.InsertUserAsync(
                            new NewUser(userId, email, displayName, authUserId, Roles.Owner, false, ForgeId.New("sec"), null, null, now), [branchId], tx)
                        .ConfigureAwait(false);
                    await store.InsertPoliciesAsync(branchId, DefaultPoliciesJson, userId, now, tx).ConfigureAwait(false);
                    await store.UseSetupTokenAsync(tokenId, tx).ConfigureAwait(false);
                    await audit.WriteAsync("setup.completed", "branch", branchId, null, new AuditActor(userId, Roles.Owner, branchId), tx).ConfigureAwait(false);
                    return new SetupCompleted(new SetupBranch(branchId, branchName), new SetupOwner(userId, email));
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary><c>POST /auth/login</c>.</summary>
    public async Task<LoginResult> LoginAsync(JsonElement body, CancellationToken ct)
    {
        Input.RequireObject(body);
        var email = Credentials.NormalizedEmail(Input.Get(body, "email"));
        await throttle.HitAsync("auth-ip", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        await throttle.HitAsync("auth", email, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        var password = Credentials.Text(body, "password");
        if (password is not { Length: > 0 and <= 256 })
        {
            throw Problem.Invalid("Enter a valid password.");
        }

        var account = await store.UserByEmailAsync(email, ct).ConfigureAwait(false);
        if (account is null || account.Status != "active" || (account.AuthChangePending && account.AuthSelfChange is null) || !Roles.IsKnown(account.Role)
            || (account.LockedUntil is { } locked && locked > clock.GetCurrentInstant()))
        {
            // Burn an equivalent password verification round-trip to prevent user-existence timing leaks.
            await provider.BurnAsync(email, password, ct).ConfigureAwait(false);
            throw Credentials.BadLogin();
        }

        var signIn = await provider.SignInAsync(email, password, ct).ConfigureAwait(false);
        if (signIn.Outcome != ProviderOutcome.Ok || !string.Equals(signIn.AuthUserId, account.AuthUserId, StringComparison.OrdinalIgnoreCase))
        {
            switch (signIn.Outcome)
            {
                case ProviderOutcome.RateLimited:
                    throw new ForgeProblemException(429, ProblemCodes.RateLimitExceeded, "Try signing in again shortly.");
                case ProviderOutcome.Unavailable:
                    throw Credentials.Unavailable();
            }

            await store.RecordFailedLoginAsync(account.Id, ct).ConfigureAwait(false);
            throw Credentials.BadLogin();
        }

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
                        await store.RevokeSessionAsync(secrets.Hash(previous), "login_rotation", tx).ConfigureAwait(false);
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
                    return new LoginResult(false, null, issued.User, issued.MustChangePassword, issued.ExpiresAt, issued.CsrfToken);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>Call only once the password proved right: before that, the answer would tell a stranger the account exists.</summary>
    private void RefuseExpiredTemporaryPassword(UserRecord? user)
    {
        if (user is { MustChangePassword: true, TemporaryPasswordExpiresAt: { } deadline } && deadline <= clock.GetCurrentInstant())
        {
            throw new ForgeProblemException(
                403, ProblemCodes.TemporaryPasswordExpired, "This temporary password has expired. Ask your gym to reset your password.");
        }
    }

    /// <summary><c>POST /auth/logout</c>.</summary>
    public async Task<LoggedOut> LogoutAsync(CancellationToken ct)
    {
        var session = currentSession.Require();
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.RevokeSessionAsync(session.Id, "logout", tx).ConfigureAwait(false);
                    await audit.WriteAsync("auth.logout", "user", session.UserId, cancellationToken: tx).ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
        await provider.SignOutAsync(everywhere: false, ct).ConfigureAwait(false);
        web.ClearSessionCookie();
        return new LoggedOut(web.RefreshCsrf(rotate: true));
    }

    /// <summary>
    /// <c>POST /auth/change-password</c>: once the provider holds the new password, every existing session is revoked (AC-028)
    /// and this browser gets a fresh session, so it stays signed in (owner decision, audit 2026-12-22). Other provider
    /// sessions are signed out.
    /// </summary>
    public async Task<PasswordChanged> ChangePasswordAsync(JsonElement body, CancellationToken ct)
    {
        var user = currentSession.Require();
        await throttle.HitAsync("change-password", user.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var newPassword = PasswordPolicy.Validate(Credentials.Text(body, "newPassword"));
        var currentPassword = Credentials.Text(body, "currentPassword");
        if (currentPassword is null || currentPassword.Length > 256)
        {
            throw Problem.Invalid("Enter the current password.");
        }

        await recheck.RefuseWhileLockedAsync(user.UserId, ct).ConfigureAwait(false);
        var (outcome, authUserId) = await provider.CheckPasswordAsync(user.Email, currentPassword, ct).ConfigureAwait(false);
        if (outcome is not (ProviderOutcome.Ok or ProviderOutcome.Rejected))
        {
            throw Credentials.Unavailable();
        }

        if (outcome != ProviderOutcome.Ok || !string.Equals(authUserId, user.AuthUserId?.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            await recheck.RecordFailureAsync(user, "password.change", "password", ct).ConfigureAwait(false);
            throw new ForgeProblemException(403, ProblemCodes.InvalidCredentials, "Current password is incorrect.");
        }

        var operation = ForgeId.New("pw");
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var locked = await store.LockUserAsync(user.UserId, tx).ConfigureAwait(false);
                    if (!await store.SessionActiveAsync(user.Id, tx).ConfigureAwait(false))
                    {
                        throw Problem.Unauthenticated();
                    }

                    RefuseExpiredTemporaryPassword(locked);

                    await store.BeginSelfChangeAsync(user.UserId, operation, tx).ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
        var updated = await provider.SetPasswordAsync(user.AuthUserId?.ToString() ?? string.Empty, newPassword, operation, ct).ConfigureAwait(false);
        if (updated != ProviderOutcome.Ok)
        {
            // The change stays pending, so this session can no longer be used: sign in again to finish or retry.
            web.ClearSessionCookie();
            throw updated == ProviderOutcome.Rejected ? Problem.Invalid("Supabase rejected the new password.") : Credentials.Unavailable();
        }

        var csrf = await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    if (!await store.SelfChangePendingAsync(user.UserId, operation, tx).ConfigureAwait(false))
                    {
                        web.ClearSessionCookie();
                        throw Problem.Conflict("The password change state changed. Sign in again to continue.");
                    }

                    await store.CompleteSelfChangeAsync(user.UserId, operation, tx).ConfigureAwait(false);
                    await audit.WriteAsync("user.password_changed", "user", user.UserId, cancellationToken: tx).ConfigureAwait(false);
                    web.ForgetCachedSession(user.Id);
                    if (user.AuthSessionId is not { } authSession || await store.LockUserAsync(user.UserId, tx).ConfigureAwait(false) is not { } refreshed)
                    {
                        web.ClearSessionCookie();
                        return web.RefreshCsrf(rotate: true);
                    }

                    // The old session is revoked (AC-028); this browser continues on a fresh one.
                    return (await issuer.IssueAsync(refreshed, authSession.ToString(), user.BranchId, tx).ConfigureAwait(false)).CsrfToken;
                },
                ct)
            .ConfigureAwait(false);
        await provider.SignOutOthersAsync(ct).ConfigureAwait(false);
        return new PasswordChanged(true, csrf);
    }

    /// <summary><c>POST /auth/switch-branch</c>. Owners gain access to any branch they switch to.</summary>
    public async Task<BranchSwitched> SwitchBranchAsync(JsonElement body, CancellationToken ct)
    {
        var session = currentSession.Require();
        Input.RequireObject(body);
        var branch = await store.BranchAsync(Input.RequiredString(Input.Get(body, "branchId"), "branchId", 64), ct).ConfigureAwait(false)
            ?? throw Problem.Missing("Branch not found.");
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    if (session.Role == Roles.Owner)
                    {
                        await store.AddUserBranchAsync(session.UserId, branch.Id, tx).ConfigureAwait(false);
                    }

                    if (!await store.HasBranchAsync(session.UserId, branch.Id, tx).ConfigureAwait(false))
                    {
                        throw Problem.Forbidden("You do not have access to the selected branch.");
                    }

                    if (!await store.SetActiveBranchAsync(session.Id, branch.Id, tx).ConfigureAwait(false))
                    {
                        throw Problem.Missing("Active session not found.");
                    }

                    await audit.WriteAsync(
                            "auth.branch_switched", "branch", branch.Id, new Dictionary<string, object?> { ["branchName"] = branch.Name },
                            new AuditActor(session.UserId, session.Role, branch.Id), tx)
                        .ConfigureAwait(false);
                    return new BranchSwitched(branch.Id, branch.Name, branch.Currency, branch.TimeZone);
                },
                ct)
            .ConfigureAwait(false);
    }
}
