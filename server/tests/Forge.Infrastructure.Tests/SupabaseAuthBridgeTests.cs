using System.Text.Json.Nodes;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Security.Supabase;
using Forge.Tests.Support;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NodaTime;

namespace Forge.Infrastructure.Tests;

/// <summary>
/// The coexistence session check (RequireAuthBinding=true, the production default) against an in-process GoTrue:
/// JWKS verification, refresh, cookie rotation, revocation, outages, legacy HS256 tokens and request coalescing.
/// </summary>
public sealed class SupabaseAuthBridgeTests : IAsyncLifetime
{
    private readonly FakeGoTrue _goTrue = new();
    private ServiceProvider _services = null!;
    private SupabaseAuthBridge _bridge = null!;

    public async ValueTask InitializeAsync()
    {
        await _goTrue.StartAsync();
        var options = TestOptions.Wrap(TestOptions.Create(o =>
        {
            o.Supabase.RequireAuthBinding = true;
            o.Supabase.Url = _goTrue.Url;
            o.Supabase.PublishableKey = "sb_publishable_test";
        }));
        _services = new ServiceCollection().AddHttpClient(SupabaseAuthBridge.HttpClientName).Services.BuildServiceProvider();
        _bridge = new SupabaseAuthBridge(
            _services.GetRequiredService<IHttpClientFactory>(),
            options,
            new ForgeCookies(options, new TestHostEnvironment()),
            SystemClock.Instance,
            NullLogger<SupabaseAuthBridge>.Instance);
    }

    public async ValueTask DisposeAsync()
    {
        _bridge.Dispose();
        await _services.DisposeAsync();
        await _goTrue.DisposeAsync();
    }

    private static DefaultHttpContext Request(params (string Name, string Value)[] cookies)
    {
        var http = new DefaultHttpContext();
        http.Request.Headers.Cookie = string.Join("; ", cookies.Select(c => $"{c.Name}={c.Value}"));
        return http;
    }

    private static IReadOnlyList<string> SetCookies(HttpContext http) => http.Response.Headers.SetCookie.Select(v => v!).ToList();

    [Fact]
    public async Task Valid_es256_session_is_verified_locally_without_refresh()
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddHours(1)), $"good-{sid}", DateTimeOffset.UtcNow.AddHours(1));
        var http = Request(("forge_auth", FakeGoTrue.CookieValue(session)));

        var claims = await _bridge.VerifyAsync(http, CancellationToken.None);

        claims.Should().Be(new SupabaseClaims(_goTrue.UserId, sid));
        _goTrue.RefreshCalls.Should().Be(0);
        _goTrue.UserCalls.Should().Be(0, "asymmetric tokens are verified against JWKS, like getClaims()");
        SetCookies(http).Should().BeEmpty();
    }

    [Fact]
    public async Task Chunked_cookie_is_reassembled()
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddHours(1)), $"good-{sid}", DateTimeOffset.UtcNow.AddHours(1));
        session["padding"] = new string('p', 4000);
        var value = FakeGoTrue.CookieValue(session);
        var http = Request(("forge_auth.0", value[..3180]), ("forge_auth.1", value[3180..]));

        (await _bridge.VerifyAsync(http, CancellationToken.None)).Should().Be(new SupabaseClaims(_goTrue.UserId, sid));
    }

    [Fact]
    public async Task Session_expiring_within_90_seconds_is_refreshed_and_cookie_rotated()
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddSeconds(30)), $"good-{sid}", DateTimeOffset.UtcNow.AddSeconds(30));
        var http = Request(("forge_auth", FakeGoTrue.CookieValue(session)));

        var claims = await _bridge.VerifyAsync(http, CancellationToken.None);

        claims.Should().Be(new SupabaseClaims(_goTrue.UserId, sid));
        _goTrue.RefreshCalls.Should().Be(1);
        var cookie = SetCookies(http).Should().ContainSingle().Which;
        cookie.Should().StartWith("forge_auth=base64-").And.Contain("max-age=34560000").And.Contain("httponly").And.Contain("samesite=lax");
        var stored = SupabaseSessionCookie.Read(new Dictionary<string, string> { ["forge_auth"] = cookie.Split(';')[0]["forge_auth=".Length..] }, "forge_auth")!;
        stored["refresh_token"]!.GetValue<string>().Should().Be($"good-{sid}");
        stored["expires_at"]!.GetValue<long>().Should().BeCloseTo(DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds(), 5);
    }

    [Fact]
    public async Task Revoked_refresh_token_fails_closed_and_clears_auth_cookies()
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddSeconds(-10)), $"revoked-{sid}", DateTimeOffset.UtcNow.AddSeconds(-10));
        var http = Request(("forge_auth", FakeGoTrue.CookieValue(session)), ("forge_auth.0", "stale"));

        (await _bridge.VerifyAsync(http, CancellationToken.None)).Should().BeNull();
        SetCookies(http).Should().HaveCount(2).And.OnlyContain(c => c.Contains("max-age=0", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Auth_outage_fails_closed_but_keeps_cookies_for_retry()
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddSeconds(-10)), $"flaky-{sid}", DateTimeOffset.UtcNow.AddSeconds(-10));
        var http = Request(("forge_auth", FakeGoTrue.CookieValue(session)));

        (await _bridge.VerifyAsync(http, CancellationToken.None)).Should().BeNull();
        SetCookies(http).Should().BeEmpty("supabase-js keeps the session on retryable errors");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Legacy_hs256_tokens_are_checked_with_gotrue(bool accepted)
    {
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueHs256(sid, accepted), $"good-{sid}", DateTimeOffset.UtcNow.AddHours(1));
        var claims = await _bridge.VerifyAsync(Request(("forge_auth", FakeGoTrue.CookieValue(session))), CancellationToken.None);

        claims.Should().Be(accepted ? new SupabaseClaims(_goTrue.UserId, sid) : null);
        _goTrue.UserCalls.Should().Be(1);
    }

    [Fact]
    public async Task Tampered_unsigned_and_unknown_key_tokens_are_rejected()
    {
        var sid = Guid.NewGuid();
        var valid = _goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddHours(1));
        var parts = valid.Split('.');
        var forgedPayload = Microsoft.IdentityModel.Tokens.Base64UrlEncoder.Encode(
            $$"""{"sub":"{{Guid.NewGuid()}}","session_id":"{{sid}}","exp":{{DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds()}}}""");
        var tampered = $"{parts[0]}.{forgedPayload}.{parts[2]}";
        var unsigned = $"{Microsoft.IdentityModel.Tokens.Base64UrlEncoder.Encode($$"""{"alg":"none","kid":"{{FakeGoTrue.KeyId}}"}""")}.{forgedPayload}.";
        var unknownKid = _goTrue.IssueEs256(sid, DateTimeOffset.UtcNow.AddHours(1), kid: "rotated-away");

        foreach (var token in new[] { tampered, unsigned, unknownKid })
        {
            var session = FakeGoTrue.Session(token, $"good-{sid}", DateTimeOffset.UtcNow.AddHours(1));
            (await _bridge.VerifyAsync(Request(("forge_auth", FakeGoTrue.CookieValue(session))), CancellationToken.None))
                .Should().BeNull();
        }
    }

    [Fact]
    public async Task Concurrent_requests_with_the_same_cookies_share_one_refresh()
    {
        _goTrue.RefreshDelay = TimeSpan.FromMilliseconds(300);
        var sid = Guid.NewGuid();
        var session = FakeGoTrue.Session(_goTrue.IssueEs256(sid, DateTimeOffset.UtcNow), $"good-{sid}", DateTimeOffset.UtcNow);
        var cookie = FakeGoTrue.CookieValue(session);
        var requests = Enumerable.Range(0, 5).Select(_ => Request(("forge_auth", cookie))).ToList();

        var results = await Task.WhenAll(requests.Select(r => _bridge.VerifyAsync(r, CancellationToken.None)));

        results.Should().OnlyContain(c => c == new SupabaseClaims(_goTrue.UserId, sid));
        _goTrue.RefreshCalls.Should().Be(1, "single-use refresh tokens must not be raced");
        requests.Should().OnlyContain(r => SetCookies(r).Count == 1, "every waiting response receives the rotated cookie");
    }

    [Fact]
    public async Task Missing_or_garbage_cookie_yields_no_claims_without_network()
    {
        (await _bridge.VerifyAsync(Request(("other", "x")), CancellationToken.None)).Should().BeNull();
        (await _bridge.VerifyAsync(Request(("forge_auth", "base64-!!!")), CancellationToken.None)).Should().BeNull();
        _goTrue.RefreshCalls.Should().Be(0);
        _goTrue.JwksCalls.Should().Be(0);
    }
}
