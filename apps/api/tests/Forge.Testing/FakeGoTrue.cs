using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Forge.Testing;

/// <summary>
/// In-process stand-in for Supabase Auth (GoTrue): JWKS with an ES256 key, refresh-token grants and
/// <c>/auth/v1/user</c>. Refresh tokens drive behavior: <c>good*</c> rotates, <c>revoked*</c> → 400, <c>flaky*</c> → 503.
/// </summary>
public sealed class FakeGoTrue : IAsyncDisposable
{
    public const string KeyId = "fake-es256-1";

    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private readonly ConcurrentDictionary<string, byte> _acceptedOpaqueTokens = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, FakeUser> _users = new(StringComparer.Ordinal);
    private WebApplication? _app;
    private int _refreshCalls;
    private int _userCalls;
    private int _jwksCalls;
    private int _logoutCalls;

    public Uri Url { get; private set; } = null!;

    public int RefreshCalls => _refreshCalls;

    public int UserCalls => _userCalls;

    public int JwksCalls => _jwksCalls;

    /// <summary>Calls to <c>/auth/v1/logout</c> (the step-up password check revokes its throwaway session).</summary>
    public int LogoutCalls => _logoutCalls;

    /// <summary>The password the password grant accepts; an email starting with <c>down</c> answers 503.</summary>
    public const string Password = "correct horse";

    /// <summary>Delay applied to refresh responses (to observe request coalescing).</summary>
    public TimeSpan RefreshDelay { get; set; } = TimeSpan.Zero;

    public Guid UserId { get; } = Guid.NewGuid();

    public async Task StartAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        _app = builder.Build();
        _app.MapGet("/auth/v1/.well-known/jwks.json", () =>
        {
            Interlocked.Increment(ref _jwksCalls);
            var p = _key.ExportParameters(false);
            return Results.Json(new { keys = new[] { new { kty = "EC", crv = "P-256", x = Base64UrlEncoder.Encode(p.Q.X), y = Base64UrlEncoder.Encode(p.Q.Y), kid = KeyId, alg = "ES256", use = "sig" } } });
        });
        _app.MapPost("/auth/v1/token", async (HttpRequest request) =>
        {
            if (request.Query["grant_type"] == "password" && !string.IsNullOrEmpty(request.Headers["apikey"]))
            {
                var credentials = await JsonNode.ParseAsync(request.Body);
                var email = credentials?["email"]?.GetValue<string>() ?? string.Empty;
                if (email.StartsWith("down", StringComparison.Ordinal))
                {
                    return Results.StatusCode(503);
                }

                var password = credentials?["password"]?.GetValue<string>();
                if (_users.TryGetValue(email, out var account))
                {
                    if (password != account.Password)
                    {
                        return Results.Json(new { error = "invalid_grant", error_description = "Invalid login credentials" }, statusCode: 400);
                    }

                    return SignedIn(account);
                }

                return password == Password
                    ? Results.Json(new { access_token = "pw-" + Guid.NewGuid().ToString("N"), token_type = "bearer", user = new { id = UserId } })
                    : Results.Json(new { error = "invalid_grant", error_description = "Invalid login credentials" }, statusCode: 400);
            }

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
        _app.MapPost("/auth/v1/logout", (HttpRequest request) =>
        {
            Interlocked.Increment(ref _logoutCalls);
            return request.Headers.Authorization.ToString().StartsWith("Bearer pw-", StringComparison.Ordinal) ? Results.NoContent() : Results.Unauthorized();
        });
        _app.MapGet("/auth/v1/user", (HttpRequest request) =>
        {
            Interlocked.Increment(ref _userCalls);
            var auth = request.Headers.Authorization.ToString();
            return auth.StartsWith("Bearer ", StringComparison.Ordinal) && _acceptedOpaqueTokens.ContainsKey(auth["Bearer ".Length..])
                ? Results.Json(new { id = UserId })
                : Results.Json(new { msg = "invalid JWT" }, statusCode: 401);
        });
        _app.MapPost("/auth/v1/otp", async (HttpRequest request) =>
        {
            var body = await JsonNode.ParseAsync(request.Body);
            return SendCode("email", body?["email"]?.GetValue<string>() ?? string.Empty) || body?["create_user"]?.GetValue<bool>() != false
                ? Results.Json(new { })
                : Results.Json(new { code = 422, error_code = "otp_disabled", msg = "Signups not allowed for otp" }, statusCode: 422);
        });
        _app.MapPost("/auth/v1/recover", async (HttpRequest request) =>
        {
            SendCode("recovery", (await JsonNode.ParseAsync(request.Body))?["email"]?.GetValue<string>() ?? string.Empty);
            return Results.Json(new { });
        });
        _app.MapPost("/auth/v1/verify", async (HttpRequest request) =>
        {
            var body = await JsonNode.ParseAsync(request.Body);
            var email = body?["email"]?.GetValue<string>() ?? string.Empty;
            var sent = new KeyValuePair<string, string>($"{body?["type"]?.GetValue<string>()}:{email}", body?["token"]?.GetValue<string>() ?? string.Empty);
            // A code works once.
            return SentCodes.TryRemove(sent) && _users.TryGetValue(email, out var account)
                ? SignedIn(account)
                : Results.Json(new { code = 403, error_code = "otp_expired", msg = "Token has expired or is invalid" }, statusCode: 403);
        });
        _app.MapPost("/auth/v1/admin/users", async (HttpRequest request) =>
        {
            var body = await JsonNode.ParseAsync(request.Body);
            var email = body?["email"]?.GetValue<string>() ?? string.Empty;
            var created = new FakeUser(Guid.NewGuid(), body?["password"]?.GetValue<string>() ?? string.Empty)
            {
                Operation = body?["app_metadata"]?["forge_operation"]?.GetValue<string>(),
            };
            if (!_users.TryAdd(email, created))
            {
                return Results.Json(new { code = 422, error_code = "email_exists", msg = "A user with this email address has already been registered" }, statusCode: 422);
            }

            if (UserCreated is { } callback)
            {
                await callback(created.Id, email);
            }

            return Results.Json(new { id = created.Id, email });
        });
        _app.MapPut("/auth/v1/admin/users/{id:guid}", async (Guid id, HttpRequest request) =>
        {
            var account = _users.Values.FirstOrDefault(u => u.Id == id);
            if (account is null)
            {
                return Results.Json(new { msg = "User not found" }, statusCode: 404);
            }

            var body = await JsonNode.ParseAsync(request.Body);
            if (body?["password"]?.GetValue<string>() is { } password)
            {
                account.Password = password;
            }

            if (body?["app_metadata"]?["forge_password_change"]?.GetValue<string>() is { } change)
            {
                account.PasswordChange = change;
            }

            return Results.Json(new { id });
        });
        await _app.StartAsync();
        Url = new Uri(_app.Urls.Single());
    }

    /// <summary>Runs after the admin API creates an identity (tests insert the matching <c>auth.users</c> row).</summary>
    public Func<Guid, string, Task>? UserCreated { get; set; }

    /// <summary>The last code "sent" to each address, as <c>email:address</c> or <c>recovery:address</c>.</summary>
    public ConcurrentDictionary<string, string> SentCodes { get; } = new(StringComparer.Ordinal);

    private bool SendCode(string kind, string email)
    {
        if (!_users.ContainsKey(email))
        {
            return false;
        }

        SentCodes[$"{kind}:{email}"] = RandomNumberGenerator.GetInt32(100_000, 1_000_000).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return true;
    }

    private IResult SignedIn(FakeUser account)
    {
        var session = Guid.NewGuid();
        return Results.Json(new JsonObject
        {
            ["access_token"] = IssueEs256(session, DateTimeOffset.UtcNow.AddHours(1), subject: account.Id),
            ["token_type"] = "bearer",
            ["expires_in"] = 3600,
            ["refresh_token"] = $"good-{session}",
            ["user"] = new JsonObject
            {
                ["id"] = account.Id.ToString(),
                ["app_metadata"] = new JsonObject { ["forge_password_change"] = account.PasswordChange },
            },
        });
    }

    /// <summary>Registers an identity: its password grant returns a full ES256 session for <paramref name="email"/>.</summary>
    public Guid AddUser(string email, string password)
    {
        var account = new FakeUser(Guid.NewGuid(), password);
        _users[email] = account;
        return account.Id;
    }

    /// <summary>The operation the admin API created an identity for (<c>app_metadata.forge_operation</c>).</summary>
    public string? OperationOf(string email) => _users.TryGetValue(email, out var account) ? account.Operation : null;

    /// <summary>The current password of a registered identity.</summary>
    public string? PasswordOf(string email) => _users.TryGetValue(email, out var account) ? account.Password : null;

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

    private sealed class FakeUser(Guid id, string password)
    {
        public Guid Id { get; } = id;

        public string Password { get; set; } = password;

        public string? PasswordChange { get; set; }

        public string? Operation { get; init; }
    }
}
