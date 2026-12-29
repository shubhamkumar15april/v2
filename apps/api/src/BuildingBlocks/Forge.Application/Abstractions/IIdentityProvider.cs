namespace Forge.Application.Abstractions;

/// <summary>How the identity provider answered a credential call.</summary>
public enum ProviderOutcome
{
    /// <summary>Accepted.</summary>
    Ok,

    /// <summary>Rejected the credentials or input (GoTrue 400/401/422).</summary>
    Rejected,

    /// <summary>GoTrue answered 429.</summary>
    RateLimited,

    /// <summary>Network failure, timeout, 5xx or not configured.</summary>
    Unavailable,
}

/// <summary>The result of a password sign-in. Ids are lower-case GUID strings, as GoTrue returns them.</summary>
public sealed record ProviderSignIn(ProviderOutcome Outcome, string? AuthUserId, string? AuthSessionId, string? PasswordChange);

/// <summary>What a code sent by email is for.</summary>
public enum EmailCodeUse
{
    /// <summary>Signing in, or proving an address.</summary>
    SignIn,

    /// <summary>Choosing a new password.</summary>
    Recovery,
}

/// <summary>A checked email code. <paramref name="AccessToken"/> belongs to the provider session the code opened.</summary>
public sealed record ProviderCodeCheck(ProviderOutcome Outcome, string? AuthUserId, string? AccessToken);

/// <summary>A verified provider identity read from the request's provider session cookies.</summary>
public sealed record ProviderClaims(string AuthUserId, string AuthSessionId);

/// <summary>
/// The sign-in identity provider. During coexistence this is Supabase Auth (GoTrue), called exactly as the BFF calls
/// it through supabase-js, so sessions issued by .NET stay valid for operations the BFF still serves. Passwords are
/// passed raw: implementations apply the bcrypt pre-hash (<c>providerPassword()</c>) themselves.
/// </summary>
public interface IIdentityProvider
{
    /// <summary>
    /// <c>provisionAccount()</c>: creates a confirmed identity tagged with <paramref name="operation"/>, or reuses the
    /// identity an earlier attempt of the same operation (or of <paramref name="orOf"/>) created, as long as no account uses
    /// it. <paramref name="keepPassword"/> leaves the password of a reused one alone. Throws 422 (provider rejected the
    /// input), 409 <c>duplicate-email</c> or 503 <c>auth-unavailable</c>.
    /// </summary>
    Task<string> ProvisionAsync(string email, string password, string operation, string? orOf, bool keepPassword, CancellationToken cancellationToken);

    /// <summary><c>unclaimedIdentity()</c>: the identity an earlier attempt at the operation created, as long as no account uses it.</summary>
    Task<string?> UnclaimedAsync(string email, string operation, CancellationToken cancellationToken);

    /// <summary>Sets a new password and, when given, records <paramref name="passwordChange"/> in the identity's app metadata.</summary>
    Task<ProviderOutcome> SetPasswordAsync(string authUserId, string password, string? passwordChange, CancellationToken cancellationToken);

    /// <summary>
    /// <c>signInWithPassword()</c> on the request's provider client: on success the provider session is written to the
    /// response cookies and its access token verified (<c>getClaims()</c>). Ok without an AuthSessionId means the
    /// provider returned no verifiable session.
    /// </summary>
    Task<ProviderSignIn> SignInAsync(string email, string password, CancellationToken cancellationToken);

    /// <summary>Asks the provider to email a code to an address it already knows; it never creates an identity.</summary>
    Task<ProviderOutcome> SendCodeAsync(string email, EmailCodeUse use, CancellationToken cancellationToken);

    /// <summary>Checks and spends a code without keeping the session it opens; end that one with <see cref="EndSessionAsync"/>.</summary>
    Task<ProviderCodeCheck> CheckCodeAsync(string email, string code, EmailCodeUse use, CancellationToken cancellationToken);

    /// <summary>Checks and spends a sign-in code, and keeps the session as <see cref="SignInAsync"/> does.</summary>
    Task<ProviderSignIn> SignInWithCodeAsync(string email, string code, CancellationToken cancellationToken);

    /// <summary>The same question about nobody, so unknown accounts cost the same time as known ones.</summary>
    Task BurnCodeAsync(string email, string code, EmailCodeUse use, CancellationToken cancellationToken);

    /// <summary>Ends a provider session that is not in the cookies (best effort), or every session of its person.</summary>
    Task EndSessionAsync(string accessToken, bool everywhere, CancellationToken cancellationToken);

    /// <summary>A password grant for a made-up address, so unknown accounts cost the same time as known ones.</summary>
    Task BurnAsync(string email, string password, CancellationToken cancellationToken);

    /// <summary><c>authClient(context).getClaims()</c>: the provider identity of the current request, or null.</summary>
    Task<ProviderClaims?> ClaimsAsync(CancellationToken cancellationToken);

    /// <summary><c>authClient(context).signOut({ scope })</c>: revokes the provider session (best effort) and clears its cookies.</summary>
    Task SignOutAsync(bool everywhere, CancellationToken cancellationToken);

    /// <summary><c>authClient(context).signOut({ scope: "others" })</c>: revokes every other provider session (best effort) and keeps this one.</summary>
    Task SignOutOthersAsync(CancellationToken cancellationToken);

    /// <summary><c>passwordClient().signInWithPassword()</c> + local sign-out: checks a password without keeping a session.</summary>
    Task<(ProviderOutcome Outcome, string? AuthUserId)> CheckPasswordAsync(string email, string password, CancellationToken cancellationToken);
}

/// <summary>Session and CSRF cookies of the current HTTP exchange (identity/session.ts).</summary>
public interface IWebSession
{
    /// <summary>The raw <c>forge_session</c> cookie, if any.</summary>
    string? PresentedToken { get; }

    /// <summary>The request's <c>User-Agent</c> (empty when absent).</summary>
    string UserAgent { get; }

    /// <summary>The address the browser is on, which the CSRF check has compared with this server's own.</summary>
    string Origin { get; }

    /// <summary>Idle lifetime (<c>FORGE_SESSION_IDLE_MINUTES</c>).</summary>
    TimeSpan IdleLifetime { get; }

    /// <summary>Absolute lifetime (<c>FORGE_SESSION_ABSOLUTE_HOURS</c>).</summary>
    TimeSpan AbsoluteLifetime { get; }

    /// <summary>Sets <c>forge_session</c> for the absolute lifetime.</summary>
    void SetSessionCookie(string rawToken);

    /// <summary>Deletes <c>forge_session</c>.</summary>
    void ClearSessionCookie();

    /// <summary>
    /// Drops the cached copy of the session (and its <c>forge_access</c> JWT, when enabled) so the next request reads the
    /// session row again, e.g. after <c>must_change_password</c> was cleared.
    /// </summary>
    void ForgetCachedSession(string sessionId);

    /// <summary><c>refreshCsrf()</c>: keeps (or with <paramref name="rotate"/> replaces) the CSRF cookie and returns the header token.</summary>
    string RefreshCsrf(bool rotate);
}

/// <summary>App-secret hashing used by identity (platform/crypto.ts).</summary>
public interface ISecretHasher
{
    /// <summary><c>hash()</c>: lower-case SHA-256 hex.</summary>
    string Hash(string raw);

    /// <summary><c>signature()</c>: base64url HMAC-SHA256 with the app secret.</summary>
    string Sign(string value);

    /// <summary><c>token()</c>: 32 random bytes, base64url (43 characters).</summary>
    string NewToken();
}

/// <summary>TOTP secrets in the <c>keyId.base64url(nonce‖tag‖ciphertext)</c> envelope (identity/mfa.ts).</summary>
public interface IMfaSecrets
{
    /// <summary>A new 20-byte secret, base32 (32 characters).</summary>
    string NewSecret();

    string Protect(string base32Secret, string userId);

    /// <summary><c>checkTotp()</c>: the matched 30-second step (±1 window) or null.</summary>
    long? Match(string envelope, string userId, string? code);
}
