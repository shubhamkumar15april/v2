using System.Net;
using System.Text.Json;
using Forge.Tests.Support;

namespace Forge.Api.Tests;

/// <summary>
/// End-to-end authentication through the real API host in both production modes:
/// coexistence (Supabase session binding, the default) and post-cutover (forge_access JWT cookie).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AuthenticationModesTests(ApiDatabase database) : IAsyncLifetime
{
    private const string JwtKey = "c2lnbmluZy1rZXktZm9yLXRlc3RzLW9ubHktMzItYnl0ZXMtbWluaW11bQ";
    private readonly FakeGoTrue _goTrue = new();

    public async ValueTask InitializeAsync() => await _goTrue.StartAsync();

    public async ValueTask DisposeAsync() => await _goTrue.DisposeAsync();

    private ForgeApiFactory BoundFactory() => new(database.RuntimeConnection, settings: new Dictionary<string, string>
    {
        ["Forge:Supabase:RequireAuthBinding"] = "true",
        ["Forge:Supabase:Url"] = _goTrue.Url.ToString(),
        ["Forge:Supabase:PublishableKey"] = "sb_publishable_test",
    });

    private ForgeApiFactory JwtFactory() => new(database.RuntimeConnection, settings: new Dictionary<string, string>
    {
        ["Forge:AccessTokens:Enabled"] = "true",
        ["Forge:AccessTokens:ActiveKeyId"] = "jwt-test",
        ["Forge:AccessTokens:SigningKeys:jwt-test"] = JwtKey,
        ["Forge:AccessTokens:SessionRecheckSeconds"] = "1",
    });

    private static HttpRequestMessage Probe(string cookies)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session");
        request.Headers.Add("Cookie", cookies);
        return request;
    }

    [Fact]
    public async Task Coexistence_requires_matching_supabase_session()
    {
        var authSession = Guid.NewGuid();
        var (token, user, _) = await database.CreateSessionAsync(authUserId: _goTrue.UserId, authSessionId: authSession);
        await using var factory = BoundFactory();
        using var client = factory.CreateApiClient();

        var matching = FakeGoTrue.CookieValue(FakeGoTrue.Session(
            _goTrue.IssueEs256(authSession, DateTimeOffset.UtcNow.AddHours(1)), $"good-{authSession}", DateTimeOffset.UtcNow.AddHours(1)));
        using (var ok = await client.SendAsync(Probe($"forge_session={token}; forge_auth={matching}")))
        {
            ok.StatusCode.Should().Be(HttpStatusCode.OK);
            JsonDocument.Parse(await ok.Content.ReadAsStringAsync()).RootElement.GetProperty("userId").GetString().Should().Be(user);
        }

        var otherSession = FakeGoTrue.CookieValue(FakeGoTrue.Session(
            _goTrue.IssueEs256(Guid.NewGuid(), DateTimeOffset.UtcNow.AddHours(1)), "good-x", DateTimeOffset.UtcNow.AddHours(1)));
        using (var mismatch = await client.SendAsync(Probe($"forge_session={token}; forge_auth={otherSession}")))
        {
            mismatch.StatusCode.Should().Be(HttpStatusCode.Unauthorized, "a Forge session is bound to one Supabase session");
            mismatch.Headers.GetValues("Set-Cookie").Should().Contain(c => c.StartsWith("forge_session=;", StringComparison.Ordinal));
        }

        using (var missing = await client.SendAsync(Probe($"forge_session={token}")))
        {
            missing.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }
    }

    [Fact]
    public async Task Coexistence_refreshes_an_expiring_supabase_session_and_returns_the_rotated_cookie()
    {
        var authSession = Guid.NewGuid();
        var (token, _, _) = await database.CreateSessionAsync(authUserId: _goTrue.UserId, authSessionId: authSession);
        await using var factory = BoundFactory();
        using var client = factory.CreateApiClient();
        var expiring = FakeGoTrue.CookieValue(FakeGoTrue.Session(
            _goTrue.IssueEs256(authSession, DateTimeOffset.UtcNow.AddSeconds(20)), $"good-{authSession}", DateTimeOffset.UtcNow.AddSeconds(20)));

        using var response = await client.SendAsync(Probe($"forge_session={token}; forge_auth={expiring}"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Headers.GetValues("Set-Cookie").Should().Contain(c => c.StartsWith("forge_auth=base64-", StringComparison.Ordinal));
        _goTrue.RefreshCalls.Should().Be(1);
    }

    [Fact]
    public async Task Jwt_mode_issues_access_cookie_and_honours_revocation_after_recheck()
    {
        var (token, user, _) = await database.CreateSessionAsync();
        await using var factory = JwtFactory();
        using var client = factory.CreateApiClient();

        string jwt;
        using (var first = await client.SendAsync(Probe($"forge_session={token}")))
        {
            first.StatusCode.Should().Be(HttpStatusCode.OK);
            var cookie = first.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("forge_access=", StringComparison.Ordinal));
            cookie.Should().Contain("httponly").And.Contain("samesite=lax").And.Contain("max-age=600");
            jwt = cookie.Split(';')[0]["forge_access=".Length..];
            jwt.Split('.').Should().HaveCount(3);
        }

        using (var withJwt = await client.SendAsync(Probe($"forge_session={token}; forge_access={jwt}")))
        {
            withJwt.StatusCode.Should().Be(HttpStatusCode.OK);
            withJwt.Headers.Contains("Set-Cookie").Should().BeFalse("a valid JWT is reused, not reissued");
            JsonDocument.Parse(await withJwt.Content.ReadAsStringAsync()).RootElement.GetProperty("userId").GetString().Should().Be(user);
        }

        await database.ExecuteAsync("UPDATE forge.sessions SET revoked_at=now() WHERE user_id=@u", ("u", user));
        await Task.Delay(TimeSpan.FromSeconds(1.5));
        using var revoked = await client.SendAsync(Probe($"forge_session={token}; forge_access={jwt}"));
        revoked.StatusCode.Should().Be(HttpStatusCode.Unauthorized, "revocation wins once the recheck window passes");
        revoked.Headers.GetValues("Set-Cookie").Should().Contain(c => c.StartsWith("forge_access=;", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Jwt_mode_rejects_a_forged_token_and_falls_back_to_the_session()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        await using var factory = JwtFactory();
        using var client = factory.CreateApiClient();
        var forged = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzaWQiOiJ4In0.c2lnbmF0dXJl";

        using var response = await client.SendAsync(Probe($"forge_session={token}; forge_access={forged}"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var cookies = response.Headers.GetValues("Set-Cookie").ToList();
        cookies.Should().Contain(c => c.StartsWith("forge_access=;", StringComparison.Ordinal));
        cookies.Should().Contain(c => c.StartsWith("forge_access=ey", StringComparison.Ordinal), "a fresh token replaces the forged one");
    }

    [Fact]
    public void Jwt_and_supabase_binding_cannot_both_be_enabled()
    {
        using var factory = new ForgeApiFactory(database.RuntimeConnection, settings: new Dictionary<string, string>
        {
            ["Forge:AccessTokens:Enabled"] = "true",
            ["Forge:AccessTokens:ActiveKeyId"] = "jwt-test",
            ["Forge:AccessTokens:SigningKeys:jwt-test"] = JwtKey,
            ["Forge:Supabase:RequireAuthBinding"] = "true",
            ["Forge:Supabase:Url"] = _goTrue.Url.ToString(),
            ["Forge:Supabase:PublishableKey"] = "k",
        });
        var act = () => factory.CreateApiClient();
        act.Should().Throw<Microsoft.Extensions.Options.OptionsValidationException>().WithMessage("*RequireAuthBinding=false*");
    }
}
