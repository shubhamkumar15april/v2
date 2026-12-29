using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Security.Passwords;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Infrastructure.Security.Identity;

/// <summary>
/// <see cref="IIdentityProvider"/> on Supabase Auth (GoTrue), matching what supabase-js does for the BFF:
/// <c>auth.admin.createUser/updateUserById</c> with the service secret, <c>signInWithPassword</c> and <c>signOut</c>
/// with the publishable key, the session stored in the chunked <c>forge_auth</c> cookies (@supabase/ssr format).
/// </summary>
internal sealed class SupabaseIdentityProvider(
    IHttpClientFactory httpClientFactory,
    IOptions<ForgeOptions> options,
    IHttpContextAccessor http,
    ForgeCookies cookies,
    SupabaseAuthBridge bridge,
    IPasswordVerifier passwords,
    ISqlExecutor sql,
    IDataScope scope,
    ICurrentSession currentSession,
    IClock clock,
    ILogger<SupabaseIdentityProvider> logger) : IIdentityProvider
{
    private SupabaseOptions Supabase => options.Value.Supabase;

    private HttpClient Client => httpClientFactory.CreateClient(SupabaseAuthBridge.HttpClientName);

    public async Task<string> ProvisionAsync(
        string email, string password, string operation, string? orOf, bool keepPassword, CancellationToken cancellationToken)
    {
        var (status, body) = await AdminAsync(
                HttpMethod.Post, "auth/v1/admin/users",
                new JsonObject
                {
                    ["email"] = email,
                    ["password"] = ProviderPassword.Encode(password),
                    ["email_confirm"] = true,
                    ["app_metadata"] = new JsonObject { ["forge_operation"] = operation },
                },
                cancellationToken)
            .ConfigureAwait(false);
        if (status is >= 200 and < 300 && body?["id"]?.GetValue<string>() is { Length: > 0 } created)
        {
            return created;
        }

        var code = body?["error_code"]?.GetValue<string>() ?? body?["code"]?.ToString();
        if (status == 422 || code == "email_exists")
        {
            // A retried request may find the identity its first attempt created (same operation key).
            var previous = await UnclaimedAsync(email, orOf is null ? [operation] : [operation, orOf], cancellationToken).ConfigureAwait(false);
            if (previous is not null && keepPassword)
            {
                return previous;
            }

            if (previous is not null
                && await SetPasswordCoreAsync(previous, new JsonObject { ["password"] = ProviderPassword.Encode(password) }, cancellationToken).ConfigureAwait(false) == ProviderOutcome.Ok)
            {
                return previous;
            }

            if (code is "weak_password" or "validation_failed")
            {
                throw Problem.Invalid("Supabase rejected the email or password.");
            }

            throw Problem.Conflict("Email is already registered.", "duplicate-email");
        }

        throw Unavailable();
    }

    public Task<string?> UnclaimedAsync(string email, string operation, CancellationToken cancellationToken) =>
        UnclaimedAsync(email, [operation], cancellationToken);

    private Task<string?> UnclaimedAsync(string email, string[] operations, CancellationToken cancellationToken) =>
        scope.AcrossOrganizationsAsync(
            currentSession.Session,
            () => sql.QuerySingleAsync(
                """
                SELECT p.uid::text FROM unnest($2::text[]) AS o(operation)
                  CROSS JOIN LATERAL (SELECT forge.provisioned_auth_user($1::text,o.operation) AS uid) p
                WHERE p.uid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM forge.users u WHERE u.auth_user_id=p.uid) LIMIT 1
                """,
                [email, operations],
                row => row.GetString(0),
                cancellationToken),
            cancellationToken);

    public Task<ProviderOutcome> SetPasswordAsync(string authUserId, string password, string? passwordChange, CancellationToken cancellationToken)
    {
        var attributes = new JsonObject { ["password"] = ProviderPassword.Encode(password) };
        if (passwordChange is not null)
        {
            attributes["app_metadata"] = new JsonObject { ["forge_password_change"] = passwordChange };
        }

        return SetPasswordCoreAsync(authUserId, attributes, cancellationToken);
    }

    public async Task<ProviderSignIn> SignInAsync(string email, string password, CancellationToken cancellationToken)
    {
        var (status, session) = await PasswordGrantAsync(email, password, cancellationToken).ConfigureAwait(false);
        return status switch
        {
            429 => new ProviderSignIn(ProviderOutcome.RateLimited, null, null, null),
            400 or 401 => new ProviderSignIn(ProviderOutcome.Rejected, null, null, null),
            < 200 or >= 300 => new ProviderSignIn(ProviderOutcome.Unavailable, null, null, null),
            _ => await KeepSessionAsync(session, cancellationToken).ConfigureAwait(false),
        };
    }

    public async Task<ProviderOutcome> SendCodeAsync(string email, EmailCodeUse use, CancellationToken cancellationToken)
    {
        // The same requests as signInWithOtp({ shouldCreateUser: false }) and resetPasswordForEmail().
        var (status, _) = use == EmailCodeUse.SignIn
            ? await PublicAsync("auth/v1/otp", new { email, create_user = false }, cancellationToken).ConfigureAwait(false)
            : await PublicAsync("auth/v1/recover", new { email }, cancellationToken).ConfigureAwait(false);
        return CodeOutcome(status);
    }

    public async Task<ProviderCodeCheck> CheckCodeAsync(string email, string code, EmailCodeUse use, CancellationToken cancellationToken)
    {
        var (status, session) = await VerifyAsync(email, code, use, cancellationToken).ConfigureAwait(false);
        var outcome = CodeOutcome(status);
        var accessToken = session?["access_token"]?.GetValue<string>();
        return outcome == ProviderOutcome.Ok && string.IsNullOrEmpty(accessToken)
            ? new ProviderCodeCheck(ProviderOutcome.Rejected, null, null)
            : new ProviderCodeCheck(outcome, session?["user"]?["id"]?.GetValue<string>(), accessToken);
    }

    public async Task<ProviderSignIn> SignInWithCodeAsync(string email, string code, CancellationToken cancellationToken)
    {
        var (status, session) = await VerifyAsync(email, code, EmailCodeUse.SignIn, cancellationToken).ConfigureAwait(false);
        var outcome = CodeOutcome(status);
        return outcome == ProviderOutcome.Ok
            ? await KeepSessionAsync(session, cancellationToken).ConfigureAwait(false)
            : new ProviderSignIn(outcome, null, null, null);
    }

    public Task BurnCodeAsync(string email, string code, EmailCodeUse use, CancellationToken cancellationToken) =>
        VerifyAsync($"invalid-{AppSecret.Hash(email)[..16]}@invalid.forge.local", code, use, cancellationToken);

    public async Task EndSessionAsync(string accessToken, bool everywhere, CancellationToken cancellationToken)
    {
        if (Supabase.Url is null || string.IsNullOrEmpty(Supabase.PublishableKey))
        {
            return;
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(Supabase.Url, $"auth/v1/logout?scope={(everywhere ? "global" : "local")}"));
        request.Headers.TryAddWithoutValidation("apikey", Supabase.PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        await SendAsync(request, cancellationToken).ConfigureAwait(false);
    }

    private static ProviderOutcome CodeOutcome(int status) => status switch
    {
        >= 200 and < 300 => ProviderOutcome.Ok,
        429 => ProviderOutcome.RateLimited,
        0 or >= 500 => ProviderOutcome.Unavailable,
        _ => ProviderOutcome.Rejected,
    };

    private Task<(int Status, JsonObject? Body)> VerifyAsync(string email, string code, EmailCodeUse use, CancellationToken cancellationToken) =>
        PublicAsync("auth/v1/verify", new { email, token = code, type = use == EmailCodeUse.SignIn ? "email" : "recovery" }, cancellationToken);

    /// <summary>Writes the provider session to the response cookies and verifies its access token.</summary>
    private async Task<ProviderSignIn> KeepSessionAsync(JsonObject? session, CancellationToken cancellationToken)
    {
        var accessToken = session?["access_token"]?.GetValue<string>();
        var userId = session?["user"]?["id"]?.GetValue<string>();
        if (session is null || string.IsNullOrEmpty(accessToken) || userId is null)
        {
            return new ProviderSignIn(ProviderOutcome.Rejected, null, null, null);
        }

        if (session["expires_at"] is null && session["expires_in"] is JsonValue expiresIn)
        {
            session["expires_at"] = (long)Math.Round(clock.GetCurrentInstant().ToUnixTimeMilliseconds() / 1000d) + (long)expiresIn.GetValue<double>();
        }

        WriteSession(session);
        var claims = await bridge.VerifyAccessTokenAsync(accessToken, cancellationToken).ConfigureAwait(false);
        var change = session["user"]?["app_metadata"]?["forge_password_change"];
        return new ProviderSignIn(
            ProviderOutcome.Ok,
            userId,
            claims?.AuthSessionId.ToString(),
            change is JsonValue value && value.TryGetValue<string>(out var text) ? text : null);
    }

    public async Task BurnAsync(string email, string password, CancellationToken cancellationToken)
    {
        var digest = AppSecret.Hash(email)[..16];
        await PasswordGrantAsync($"invalid-{digest}@invalid.forge.local", password, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ProviderClaims?> ClaimsAsync(CancellationToken cancellationToken)
    {
        if (http.HttpContext is not { } context)
        {
            return null;
        }

        var claims = await bridge.VerifyAsync(context, cancellationToken).ConfigureAwait(false);
        return claims is null ? null : new ProviderClaims(claims.AuthUserId.ToString(), claims.AuthSessionId.ToString());
    }

    public Task SignOutAsync(bool everywhere, CancellationToken cancellationToken) =>
        SignOutAsync(everywhere ? "global" : "local", clearCookies: true, cancellationToken);

    public Task SignOutOthersAsync(CancellationToken cancellationToken) => SignOutAsync("others", clearCookies: false, cancellationToken);

    private async Task SignOutAsync(string scope, bool clearCookies, CancellationToken cancellationToken)
    {
        if (http.HttpContext is not { } context)
        {
            return;
        }

        var present = SupabaseSessionCookie.Collect(context.Request.Cookies, Supabase.AuthCookieName);
        if (present.Count == 0)
        {
            return;
        }

        var session = SupabaseSessionCookie.Read(present.ToDictionary(c => c.Key, c => c.Value, StringComparer.Ordinal), Supabase.AuthCookieName);
        var accessToken = session?["access_token"]?.GetValue<string>();
        if (!string.IsNullOrEmpty(accessToken) && Supabase.Url is not null && !string.IsNullOrEmpty(Supabase.PublishableKey))
        {
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(Supabase.Url, $"auth/v1/logout?scope={scope}"));
                request.Headers.TryAddWithoutValidation("apikey", Supabase.PublishableKey);
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                using var response = await Client.SendAsync(request, cancellationToken).ConfigureAwait(false);
                if ((int)response.StatusCode >= 500)
                {
                    // supabase-js keeps the stored session when GoTrue fails; the Forge session is still revoked.
                    return;
                }
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
            {
                logger.LogWarning(ex, "Supabase sign-out failed");
                return;
            }
        }

        if (!clearCookies)
        {
            return;
        }

        foreach (var (name, value) in SupabaseSessionCookie.Clear(present.Select(c => c.Key)))
        {
            cookies.Write(context, name, value, TimeSpan.Zero);
        }
    }

    public async Task<(ProviderOutcome Outcome, string? AuthUserId)> CheckPasswordAsync(string email, string password, CancellationToken cancellationToken)
    {
        var (result, authUserId) = await passwords.VerifyAsync(email, ProviderPassword.Encode(password), cancellationToken).ConfigureAwait(false);
        return result switch
        {
            PasswordCheckResult.Valid => (ProviderOutcome.Ok, authUserId?.ToString()),
            PasswordCheckResult.Invalid => (ProviderOutcome.Rejected, null),
            _ => (ProviderOutcome.Unavailable, null),
        };
    }

    private static ForgeProblemException Unavailable() =>
        new(503, ProblemCodes.AuthUnavailable, "Supabase Auth is temporarily unavailable.");

    private async Task<ProviderOutcome> SetPasswordCoreAsync(string authUserId, JsonObject attributes, CancellationToken cancellationToken)
    {
        var (status, _) = await AdminAsync(HttpMethod.Put, $"auth/v1/admin/users/{Uri.EscapeDataString(authUserId)}", attributes, cancellationToken).ConfigureAwait(false);
        return status switch
        {
            >= 200 and < 300 => ProviderOutcome.Ok,
            422 => ProviderOutcome.Rejected,
            _ => ProviderOutcome.Unavailable,
        };
    }

    private async Task<(int Status, JsonObject? Body)> AdminAsync(HttpMethod method, string path, JsonObject body, CancellationToken cancellationToken)
    {
        if (Supabase.Url is null || string.IsNullOrEmpty(Supabase.SecretKey))
        {
            return (0, null);
        }

        using var request = new HttpRequestMessage(method, new Uri(Supabase.Url, path)) { Content = JsonContent.Create(body) };
        request.Headers.TryAddWithoutValidation("apikey", Supabase.SecretKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Supabase.SecretKey);
        return await SendAsync(request, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(int Status, JsonObject? Body)> PasswordGrantAsync(string email, string password, CancellationToken cancellationToken)
    {
        return await PublicAsync("auth/v1/token?grant_type=password", new { email, password = ProviderPassword.Encode(password) }, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>A request supabase-js makes with the publishable key.</summary>
    private async Task<(int Status, JsonObject? Body)> PublicAsync<T>(string path, T body, CancellationToken cancellationToken)
    {
        if (Supabase.Url is null || string.IsNullOrEmpty(Supabase.PublishableKey))
        {
            return (0, null);
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(Supabase.Url, path)) { Content = JsonContent.Create(body) };
        request.Headers.TryAddWithoutValidation("apikey", Supabase.PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Supabase.PublishableKey);
        request.Headers.TryAddWithoutValidation("X-Supabase-Api-Version", "2024-01-01");
        return await SendAsync(request, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(int Status, JsonObject? Body)> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        try
        {
            using var response = await Client.SendAsync(request, cancellationToken).ConfigureAwait(false);
            var text = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            JsonObject? body = null;
            try
            {
                body = text.Length == 0 ? null : JsonNode.Parse(text) as JsonObject;
            }
            catch (System.Text.Json.JsonException)
            {
            }

            return ((int)response.StatusCode, body);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Supabase Auth request failed");
            return (0, null);
        }
    }

    private void WriteSession(JsonObject session)
    {
        if (http.HttpContext is not { } context)
        {
            return;
        }

        var name = Supabase.AuthCookieName;
        var existing = SupabaseSessionCookie.Collect(context.Request.Cookies, name).Select(c => c.Key);
        foreach (var (cookie, value) in SupabaseSessionCookie.Encode(session, name, existing))
        {
            cookies.Write(context, cookie, value, value.Length == 0 ? TimeSpan.Zero : cookies.AuthCookieMaxAge);
        }
    }
}

/// <inheritdoc cref="IWebSession"/>
internal sealed class WebSession(IHttpContextAccessor http, ForgeCookies cookies, CsrfProtector csrf, IMemoryCache cache, IOptions<ForgeOptions> options) : IWebSession
{
    private HttpContext Context => http.HttpContext ?? throw new InvalidOperationException("No HTTP request.");

    public string? PresentedToken => http.HttpContext?.Request.Cookies[ForgeCookies.Session];

    public string UserAgent => http.HttpContext?.Request.Headers.UserAgent.ToString() ?? string.Empty;

    public string Origin =>
        http.HttpContext is not { Request: var request } ? string.Empty
        : request.Headers.Origin.ToString() is { Length: > 0 } origin ? origin : $"{request.Scheme}://{request.Host}";

    public TimeSpan IdleLifetime => TimeSpan.FromMinutes(options.Value.Session.IdleMinutes);

    public TimeSpan AbsoluteLifetime => TimeSpan.FromHours(options.Value.Session.AbsoluteHours);

    public void SetSessionCookie(string rawToken) => cookies.Write(Context, ForgeCookies.Session, rawToken, AbsoluteLifetime);

    public void ClearSessionCookie()
    {
        cookies.Delete(Context, ForgeCookies.Session);
        if (Context.Request.Cookies.ContainsKey(ForgeCookies.AccessToken))
        {
            cookies.Delete(Context, ForgeCookies.AccessToken);
        }
    }

    public void ForgetCachedSession(string sessionId)
    {
        cache.Remove(ForgeAuthenticationHandler.CacheKey(sessionId));
        if (Context.Request.Cookies.ContainsKey(ForgeCookies.AccessToken))
        {
            cookies.Delete(Context, ForgeCookies.AccessToken);
        }
    }

    public string RefreshCsrf(bool rotate) => csrf.Issue(Context, rotate);
}

/// <inheritdoc cref="ISecretHasher"/>
internal sealed class SecretHasher(AppSecret secret) : ISecretHasher
{
    public string Hash(string raw) => AppSecret.Hash(raw);

    public string Sign(string value) => secret.Sign(value);

    public string NewToken() => AppSecret.NewToken();
}

/// <inheritdoc cref="IMfaSecrets"/>
internal sealed class MfaSecrets(MfaSecretProtector protector, IClock clock) : IMfaSecrets
{
    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public string NewSecret()
    {
        var bytes = RandomNumberGenerator.GetBytes(20);
        var builder = new StringBuilder(32);
        int buffer = 0, bits = 0;
        foreach (var value in bytes)
        {
            buffer = (buffer << 8) | value;
            bits += 8;
            while (bits >= 5)
            {
                builder.Append(Alphabet[(buffer >> (bits - 5)) & 31]);
                bits -= 5;
            }
        }

        return builder.ToString();
    }

    public string Protect(string base32Secret, string userId) => protector.Protect(base32Secret, userId);

    public long? Match(string envelope, string userId, string? code)
    {
        if (code is null || !System.Text.RegularExpressions.Regex.IsMatch(code.Trim(), "^[0-9]{6}$"))
        {
            return null;
        }

        return Totp.Match(protector.Unprotect(envelope, userId), code, clock.GetCurrentInstant());
    }
}
