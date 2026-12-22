using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using NodaTime;

namespace Forge.Infrastructure.Security.Supabase;

/// <summary>Verified Supabase Auth identity bound to a Forge session.</summary>
public sealed record SupabaseClaims(Guid AuthUserId, Guid AuthSessionId);

/// <summary>
/// Coexistence port of <c>verifiedAuthClaims()</c> (platform/supabase-auth.ts) with the behavior of
/// supabase-js <c>getClaims()</c>: refresh the session when it expires within 90 s, verify asymmetric JWTs locally
/// against the project JWKS, otherwise ask GoTrue (<c>/auth/v1/user</c>). Concurrent requests with the same cookie set
/// share one verification so single-use refresh tokens are not raced.
/// </summary>
public sealed class SupabaseAuthBridge(
    IHttpClientFactory httpClientFactory,
    IOptions<ForgeOptions> options,
    ForgeCookies cookies,
    IClock clock,
    ILogger<SupabaseAuthBridge> logger) : IDisposable
{
    public const string HttpClientName = "supabase-auth";
    private static readonly Duration ExpiryMargin = Duration.FromSeconds(90);
    private static readonly TimeSpan CookieMaxAge = TimeSpan.FromDays(400);
    private static readonly TimeSpan JwksTtl = TimeSpan.FromMinutes(10);
    // Instance state: the bridge is a singleton per host, so caches are per host and never shared across tests.
    private readonly ConcurrentDictionary<string, Lazy<Task<Outcome>>> _inFlight = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _jwksLock = new(1, 1);
    private readonly ConcurrentDictionary<string, (JsonWebKeySet Keys, DateTimeOffset ExpiresAt)> _jwks = new(StringComparer.Ordinal);

    public void Dispose() => _jwksLock.Dispose();

    public async Task<SupabaseClaims?> VerifyAsync(HttpContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        var name = options.Value.Supabase.AuthCookieName;
        var present = SupabaseSessionCookie.Collect(context.Request.Cookies, name);
        if (present.Count == 0)
        {
            return null;
        }

        var cacheKey = AppSecret.Hash(string.Join(';', present.Select(c => $"{c.Key}={c.Value}").Order(StringComparer.Ordinal)));
        var lazy = _inFlight.GetOrAdd(cacheKey, _ => new Lazy<Task<Outcome>>(() => ResolveAsync(present, CancellationToken.None)));
        Outcome outcome;
        try
        {
            outcome = await lazy.Value.WaitAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            if (lazy.IsValueCreated && lazy.Value.IsCompleted)
            {
                _inFlight.TryRemove(new KeyValuePair<string, Lazy<Task<Outcome>>>(cacheKey, lazy));
            }
        }

        foreach (var (cookieName, value) in outcome.CookiesToSet)
        {
            cookies.Write(context, cookieName, value, value.Length == 0 ? TimeSpan.Zero : CookieMaxAge);
        }

        return outcome.Claims;
    }

    /// <summary><c>getClaims(accessToken)</c> for a token GoTrue just issued (sign-in).</summary>
    public async Task<SupabaseClaims?> VerifyAccessTokenAsync(string accessToken, CancellationToken cancellationToken)
    {
        var supabase = options.Value.Supabase;
        try
        {
            return supabase.Url is null || string.IsNullOrWhiteSpace(supabase.PublishableKey) ? null : await VerifyTokenAsync(supabase, accessToken, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or SecurityTokenException or ArgumentException)
        {
            logger.LogWarning(ex, "Supabase access token verification failed");
            return null;
        }
    }

    private async Task<Outcome> ResolveAsync(IReadOnlyList<KeyValuePair<string, string>> present, CancellationToken ct)
    {
        try
        {
            var supabase = options.Value.Supabase;
            if (supabase.Url is null || string.IsNullOrWhiteSpace(supabase.PublishableKey))
            {
                throw new InvalidOperationException("Forge:Supabase:Url and PublishableKey are required while RequireAuthBinding is enabled.");
            }

            var map = present.ToDictionary(c => c.Key, c => c.Value, StringComparer.Ordinal);
            var names = present.Select(c => c.Key).ToList();
            var session = SupabaseSessionCookie.Read(map, supabase.AuthCookieName);
            if (session is null)
            {
                return new Outcome(null, []);
            }

            var writes = new List<(string, string)>();
            var expiresAt = ReadLong(session, "expires_at");
            if (expiresAt is null || Instant.FromUnixTimeSeconds(expiresAt.Value) - clock.GetCurrentInstant() < ExpiryMargin)
            {
                var refreshToken = session["refresh_token"]?.GetValue<string>();
                if (string.IsNullOrEmpty(refreshToken))
                {
                    return new Outcome(null, SupabaseSessionCookie.Clear(names));
                }

                var refreshed = await RefreshAsync(supabase, refreshToken, ct).ConfigureAwait(false);
                if (refreshed.Session is null)
                {
                    return new Outcome(null, refreshed.Retryable ? [] : SupabaseSessionCookie.Clear(names));
                }

                session = refreshed.Session;
                writes.AddRange(SupabaseSessionCookie.Encode(session, supabase.AuthCookieName, names));
            }

            var accessToken = session["access_token"]?.GetValue<string>();
            var claims = string.IsNullOrEmpty(accessToken) ? null : await VerifyTokenAsync(supabase, accessToken, ct).ConfigureAwait(false);
            return new Outcome(claims, writes);
        }
#pragma warning disable CA1031 // Any verification failure must fail closed (no session), never surface as 500.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            logger.LogWarning(ex, "Supabase session verification failed");
            return new Outcome(null, []);
        }
    }

    private async Task<(JsonObject? Session, bool Retryable)> RefreshAsync(SupabaseOptions supabase, string refreshToken, CancellationToken ct)
    {
        var client = httpClientFactory.CreateClient(HttpClientName);
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(supabase.Url!, "/auth/v1/token?grant_type=refresh_token"))
        {
            Content = JsonContent.Create(new { refresh_token = refreshToken }),
        };
        AddApiHeaders(request, supabase.PublishableKey!);
        try
        {
            using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                // supabase-js removes the stored session only for non-retryable (4xx) Auth errors.
                var retryable = (int)response.StatusCode >= 500 || response.StatusCode == HttpStatusCode.TooManyRequests;
                return (null, retryable);
            }

            var body = await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false);
            if (body is null || body["access_token"] is null)
            {
                return (null, false);
            }

            if (body["expires_at"] is null && ReadLong(body, "expires_in") is { } expiresIn)
            {
                body["expires_at"] = (long)Math.Round(clock.GetCurrentInstant().ToUnixTimeMilliseconds() / 1000d) + expiresIn;
            }

            return (body, false);
        }
        catch (HttpRequestException)
        {
            return (null, true);
        }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        {
            return (null, true);
        }
    }

    private async Task<SupabaseClaims?> VerifyTokenAsync(SupabaseOptions supabase, string token, CancellationToken ct)
    {
        var handler = new JsonWebTokenHandler();
        if (!handler.CanReadToken(token))
        {
            return null;
        }

        var jwt = handler.ReadJsonWebToken(token);
        var symmetric = string.IsNullOrEmpty(jwt.Alg) || jwt.Alg.StartsWith("HS", StringComparison.Ordinal) || string.IsNullOrEmpty(jwt.Kid);
        var key = symmetric ? null : await FindJwkAsync(supabase, jwt.Kid, ct).ConfigureAwait(false);
        if (key is null)
        {
            // Symmetric tokens (or unknown keys) are verified by GoTrue, as getClaims() falls back to getUser().
            if (!await GoTrueAcceptsAsync(supabase, token, ct).ConfigureAwait(false))
            {
                return null;
            }
        }
        else
        {
            var result = await handler.ValidateTokenAsync(token, new TokenValidationParameters
            {
                IssuerSigningKey = key,
                ValidateIssuerSigningKey = true,
                ValidateIssuer = false,
                ValidateAudience = false,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.Zero,
            }).ConfigureAwait(false);
            if (!result.IsValid)
            {
                return null;
            }
        }

        return Guid.TryParse(jwt.Subject, out var sub)
            && jwt.TryGetPayloadValue<string>("session_id", out var sidText)
            && Guid.TryParse(sidText, out var sid)
            ? new SupabaseClaims(sub, sid)
            : null;
    }

    private async Task<JsonWebKey?> FindJwkAsync(SupabaseOptions supabase, string kid, CancellationToken ct)
    {
        var set = await GetJwksAsync(supabase, forceRefresh: false, ct).ConfigureAwait(false);
        var key = set?.Keys.FirstOrDefault(k => k.Kid == kid);
        if (key is null)
        {
            set = await GetJwksAsync(supabase, forceRefresh: true, ct).ConfigureAwait(false);
            key = set?.Keys.FirstOrDefault(k => k.Kid == kid);
        }

        return key;
    }

    private async Task<JsonWebKeySet?> GetJwksAsync(SupabaseOptions supabase, bool forceRefresh, CancellationToken ct)
    {
        var cacheKey = supabase.Url!.AbsoluteUri;
        if (!forceRefresh && _jwks.TryGetValue(cacheKey, out var cached) && DateTimeOffset.UtcNow < cached.ExpiresAt)
        {
            return cached.Keys;
        }

        await _jwksLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!forceRefresh && _jwks.TryGetValue(cacheKey, out cached) && DateTimeOffset.UtcNow < cached.ExpiresAt)
            {
                return cached.Keys;
            }

            var client = httpClientFactory.CreateClient(HttpClientName);
            using var response = await client.GetAsync(new Uri(supabase.Url!, "/auth/v1/.well-known/jwks.json"), ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                return _jwks.TryGetValue(cacheKey, out cached) ? cached.Keys : null;
            }

            var keys = new JsonWebKeySet(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
            _jwks[cacheKey] = (keys, DateTimeOffset.UtcNow.Add(JwksTtl));
            return keys;
        }
        finally
        {
            _jwksLock.Release();
        }
    }

    private async Task<bool> GoTrueAcceptsAsync(SupabaseOptions supabase, string token, CancellationToken ct)
    {
        var client = httpClientFactory.CreateClient(HttpClientName);
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(supabase.Url!, "/auth/v1/user"));
        request.Headers.TryAddWithoutValidation("apikey", supabase.PublishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
        return response.IsSuccessStatusCode;
    }

    private static void AddApiHeaders(HttpRequestMessage request, string apiKey)
    {
        request.Headers.TryAddWithoutValidation("apikey", apiKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        request.Headers.TryAddWithoutValidation("X-Supabase-Api-Version", "2024-01-01");
    }

    private static long? ReadLong(JsonObject node, string property)
    {
        var value = node[property];
        if (value is null)
        {
            return null;
        }

        return value.GetValueKind() switch
        {
            System.Text.Json.JsonValueKind.Number => (long)value.GetValue<double>(),
            System.Text.Json.JsonValueKind.String when long.TryParse(value.GetValue<string>(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) => parsed,
            _ => null,
        };
    }

    private sealed record Outcome(SupabaseClaims? Claims, IReadOnlyList<(string Name, string Value)> CookiesToSet);
}
