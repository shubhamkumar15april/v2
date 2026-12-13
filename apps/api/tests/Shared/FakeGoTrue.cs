using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Forge.Tests.Support;

/// <summary>
/// In-process stand-in for Supabase Auth (GoTrue): JWKS with an ES256 key, refresh-token grants and
/// <c>/auth/v1/user</c>. Refresh tokens drive behavior: <c>good*</c> rotates, <c>revoked*</c> → 400, <c>flaky*</c> → 503.
/// </summary>
public sealed class FakeGoTrue : IAsyncDisposable
{
    public const string KeyId = "fake-es256-1";

    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private readonly ConcurrentDictionary<string, byte> _acceptedOpaqueTokens = new(StringComparer.Ordinal);
    private WebApplication? _app;
    private int _refreshCalls;
    private int _userCalls;
    private int _jwksCalls;

    public Uri Url { get; private set; } = null!;

    public int RefreshCalls => _refreshCalls;

    public int UserCalls => _userCalls;

    public int JwksCalls => _jwksCalls;

    /// <summary>Delay applied to refresh responses (to observe request coalescing).</summary>
    public TimeSpan RefreshDelay { get; set; } = TimeSpan.Zero;

    public Guid UserId { get; } = Guid.NewGuid();

    public async Task StartAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        _app = builder.Build();
        _app.MapGet("/auth/v1/.well-known/jwks.json", () =>
        {
            Interlocked.Increment(ref _jwksCalls);
            var p = _key.ExportParameters(false);
            return Results.Json(new { keys = new[] { new { kty = "EC", crv = "P-256", x = Base64UrlEncoder.Encode(p.Q.X), y = Base64UrlEncoder.Encode(p.Q.Y), kid = KeyId, alg = "ES256", use = "sig" } } });
        });
        _app.MapPost("/auth/v1/token", async (HttpRequest request) =>
        {
            Interlocked.Increment(ref _refreshCalls);
            if (request.Query["grant_type"] != "refresh_token" || string.IsNullOrEmpty(request.Headers["apikey"]))
            {
                return Results.BadRequest();
            }

            var body = await JsonNode.ParseAsync(request.Body);
            var refresh = body?["refresh_token"]?.GetValue<string>() ?? string.Empty;
            await Task.Delay(RefreshDelay);
            if (refresh.StartsWith("revoked", StringComparison.Ordinal))
            {
                return Results.Json(new { error = "invalid_grant", error_description = "Invalid Refresh Token" }, statusCode: 400);
            }

            if (refresh.StartsWith("flaky", StringComparison.Ordinal))
            {
                return Results.StatusCode(503);
            }

            var sessionId = Guid.Parse(refresh["good-".Length..]);
            return Results.Json(new
            {
                access_token = IssueEs256(sessionId, DateTimeOffset.UtcNow.AddHours(1)),
                token_type = "bearer",
                expires_in = 3600,
                refresh_token = $"good-{sessionId}",
                user = new { id = UserId },
            });
        });
        _app.MapGet("/auth/v1/user", (HttpRequest request) =>
        {
            Interlocked.Increment(ref _userCalls);
            var auth = request.Headers.Authorization.ToString();
            return auth.StartsWith("Bearer ", StringComparison.Ordinal) && _acceptedOpaqueTokens.ContainsKey(auth["Bearer ".Length..])
                ? Results.Json(new { id = UserId })
                : Results.Json(new { msg = "invalid JWT" }, statusCode: 401);
        });
        await _app.StartAsync();
        Url = new Uri(_app.Urls.Single());
    }

    /// <summary>An access token signed with the published ES256 key.</summary>
    public string IssueEs256(Guid sessionId, DateTimeOffset expires, string kid = KeyId, Guid? subject = null) =>
        new JsonWebTokenHandler { SetDefaultTimesOnTokenCreation = false }.CreateToken(new SecurityTokenDescriptor
        {
            Expires = expires.UtcDateTime,
            IssuedAt = DateTime.UtcNow.AddMinutes(-1),
            SigningCredentials = new SigningCredentials(new ECDsaSecurityKey(_key) { KeyId = kid }, SecurityAlgorithms.EcdsaSha256),
            Claims = new Dictionary<string, object> { ["sub"] = (subject ?? UserId).ToString(), ["session_id"] = sessionId.ToString(), ["role"] = "authenticated" },
        });

    /// <summary>A legacy HS256 token. GoTrue accepts it only when <paramref name="accepted"/> is true.</summary>
    public string IssueHs256(Guid sessionId, bool accepted)
    {
        var token = new JsonWebTokenHandler { SetDefaultTimesOnTokenCreation = false }.CreateToken(new SecurityTokenDescriptor
        {
            Expires = DateTime.UtcNow.AddHours(1),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32)), SecurityAlgorithms.HmacSha256),
            Claims = new Dictionary<string, object> { ["sub"] = UserId.ToString(), ["session_id"] = sessionId.ToString() },
        });
        if (accepted)
        {
            _acceptedOpaqueTokens[token] = 0;
        }

        return token;
    }

    /// <summary>Session JSON as @supabase/ssr stores it.</summary>
    public static JsonObject Session(string accessToken, string refreshToken, DateTimeOffset expiresAt) => new()
    {
        ["access_token"] = accessToken,
        ["token_type"] = "bearer",
        ["expires_in"] = 3600,
        ["expires_at"] = expiresAt.ToUnixTimeSeconds(),
        ["refresh_token"] = refreshToken,
        ["user"] = new JsonObject { ["id"] = "u" },
    };

    /// <summary><c>base64-</c> + base64url(JSON), the @supabase/ssr cookie value.</summary>
    public static string CookieValue(JsonObject session) =>
        "base64-" + Base64UrlEncoder.Encode(Encoding.UTF8.GetBytes(session.ToJsonString()));

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
        }

        _key.Dispose();
    }
}
