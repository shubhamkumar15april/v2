using System.Buffers.Binary;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Forge.Infrastructure.Crypto;

namespace Forge.IntegrationTests.Api.Modules.Identity;

/// <summary>
/// identity/*.ts and the accounts half of admin.ts served by Forge.Modules.Identity, with Supabase Auth replaced by
/// <see cref="FakeGoTrue"/>: sign-in, session, sign-out, password change, MFA enrolment and challenge, accounts.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class IdentityTests(ApiDatabase database) : IAsyncLifetime
{
    private static readonly AppSecret Secret = new(ApiDatabase.AppSecretValue);
    private readonly FakeGoTrue _goTrue = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public async ValueTask InitializeAsync()
    {
        await _goTrue.StartAsync();
        _goTrue.UserCreated = (id, email) => database.ExecuteAsync(
            "INSERT INTO auth.users (id,email) VALUES (@id::uuid,@email)", ("id", id.ToString()), ("email", email));
        _factory = new ForgeApiFactory(database.RuntimeConnection, settings: new Dictionary<string, string>
        {
            ["Forge:Supabase:Url"] = _goTrue.Url.ToString(),
            ["Forge:Supabase:PublishableKey"] = "sb_publishable_test",
            ["Forge:Supabase:SecretKey"] = "sb_secret_test",
        });
        _client = _factory.CreateApiClient();
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
        await _goTrue.DisposeAsync();
    }

    [Fact]
    public async Task Sign_in_reads_the_session_and_signs_out()
    {
        var (email, password, _) = await AccountAsync("owner");
        var status = await SendAsync(HttpMethod.Get, "/api/v1/setup/status");
        status.Body.GetProperty("initialized").GetBoolean().Should().BeTrue();
        var setup = await SendAsync(HttpMethod.Post, "/api/v1/setup", json: """
            {"setupToken":"nope","branch":{"name":"B","timeZone":"Asia/Kolkata","defaultCountryCode":"+91","financialYearStartMonth":4},
             "owner":{"email":"o@example.com","displayName":"O","password":"Correct-Horse-Battery-9"}}
            """);
        setup.Status.Should().Be(HttpStatusCode.Conflict);
        Code(setup.Body).Should().Be("setup-complete");

        var invalid = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: """{"email":"not-an-email","password":"x"}""");
        Detail(invalid.Body).Should().Be("Enter a valid email address.");
        var wrong = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"wrong password"}""");
        wrong.Status.Should().Be(HttpStatusCode.Unauthorized);
        Code(wrong.Body).Should().Be("invalid-credentials");
        (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE email=@e", null, ("e", email))).Should().Be(1);

        var login = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email.ToUpperInvariant()}}","password":"{{password}}"}""");
        login.Status.Should().Be(HttpStatusCode.OK);
        login.Body.GetProperty("mfaRequired").GetBoolean().Should().BeFalse();
        login.Body.GetProperty("user").GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).Should().Contain("accounts");
        var cookies = Cookies(login.Response);
        cookies.Should().ContainKey("forge_session").And.ContainKey("forge_csrf");
        cookies.Keys.Should().Contain(k => k.StartsWith("forge_auth", StringComparison.Ordinal));
        (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE email=@e", null, ("e", email))).Should().Be(0);

        var session = await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: cookies);
        session.Body.GetProperty("authenticated").GetBoolean().Should().BeTrue();
        session.Body.GetProperty("user").GetProperty("role").GetString().Should().Be("owner");
        session.Body.GetProperty("csrfToken").GetString().Should().NotBeNullOrEmpty();

        var logout = await SendAsync(HttpMethod.Post, "/api/v1/auth/logout", cookies: cookies);
        logout.Status.Should().Be(HttpStatusCode.OK);
        Cookies(logout.Response).Should().NotContainKey("forge_session");
        (await database.ScalarAsync<string>(
            "SELECT revoke_reason FROM forge.sessions WHERE id=@id", null, ("id", AppSecret.Hash(cookies["forge_session"])))).Should().Be("logout");
        var anonymous = await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: new Dictionary<string, string> { ["forge_session"] = cookies["forge_session"] });
        anonymous.Body.GetProperty("authenticated").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Password_change_rotates_the_provider_password_and_the_session()
    {
        var (email, password, _) = await AccountAsync("manager");
        var cookies = Cookies((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"{{password}}"}""")).Response);
        var otherDevice = Cookies((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"{{password}}"}""")).Response);

        var weak = await SendAsync(HttpMethod.Post, "/api/v1/auth/change-password", cookies: cookies, json: """{"currentPassword":"x","newPassword":"short"}""");
        Detail(weak.Body).Should().Be("Password must be between 12 and 256 characters.");
        var wrong = await SendAsync(
            HttpMethod.Post, "/api/v1/auth/change-password", cookies: cookies, json: """{"currentPassword":"nope nope nope","newPassword":"Correct-Horse-Battery-9"}""");
        wrong.Status.Should().Be(HttpStatusCode.Forbidden);
        Detail(wrong.Body).Should().Be("Current password is incorrect.");

        var changed = await SendAsync(
            HttpMethod.Post, "/api/v1/auth/change-password", cookies: cookies,
            json: $$"""{"currentPassword":"{{password}}","newPassword":"Correct-Horse-Battery-9"}""");
        changed.Status.Should().Be(HttpStatusCode.OK);
        changed.Body.GetProperty("changed").GetBoolean().Should().BeTrue();
        _goTrue.PasswordOf(email).Should().Be("Correct-Horse-Battery-9");
        (await database.ScalarAsync<bool>("SELECT auth_change_pending FROM forge.users WHERE email=@e", null, ("e", email))).Should().BeFalse();

        // Every existing session is revoked (AC-028) ...
        foreach (var old in new[] { cookies, otherDevice })
        {
            (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: old)).Body.GetProperty("authenticated").GetBoolean().Should().BeFalse();
            (await database.ScalarAsync<string>(
                "SELECT revoke_reason FROM forge.sessions WHERE id=@id", null, ("id", AppSecret.Hash(old["forge_session"])))).Should().Be("password_changed");
        }

        // ... and this browser stays signed in on a fresh session (owner decision, audit 2026-12-22).
        var fresh = new Dictionary<string, string>(cookies, StringComparer.Ordinal);
        foreach (var (name, value) in Cookies(changed.Response))
        {
            fresh[name] = value;
        }

        fresh["forge_session"].Should().NotBe(cookies["forge_session"]);
        var stillSignedIn = await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: fresh);
        stillSignedIn.Body.GetProperty("authenticated").GetBoolean().Should().BeTrue();
        stillSignedIn.Body.GetProperty("mustChangePassword").GetBoolean().Should().BeFalse();
        changed.Body.GetProperty("csrfToken").GetString().Should().NotBeNullOrEmpty();

        var again = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"Correct-Horse-Battery-9"}""");
        again.Status.Should().Be(HttpStatusCode.OK);
        again.Body.GetProperty("mustChangePassword").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Mfa_enrolment_then_challenge_with_totp_and_recovery_code()
    {
        var (email, password, userId) = await AccountAsync("owner");
        var cookies = Cookies((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"{{password}}"}""")).Response);

        var setup = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", cookies: cookies);
        var secret = setup.Body.GetProperty("secretBase32").GetString()!;
        setup.Body.GetProperty("otpauthUri").GetString().Should().StartWith($"otpauth://totp/Forge:{Uri.EscapeDataString(email)}?secret={secret}");
        var bad = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", cookies: cookies, json: """{"code":"000000"}""");
        if (Totp(secret, 0) != "000000")
        {
            Detail(bad.Body).Should().Be("Invalid MFA code.");
        }

        var verified = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", cookies: cookies, json: $$"""{"code":"{{Totp(secret, 0)}}"}""");
        verified.Status.Should().Be(HttpStatusCode.OK);
        var codes = verified.Body.GetProperty("recoveryCodes").EnumerateArray().Select(c => c.GetString()!).ToList();
        codes.Should().HaveCount(8).And.OnlyContain(c => c.Length == 23 && c[5] == '-');
        var rotated = Cookies(verified.Response);
        (await SendAsync(HttpMethod.Get, "/api/v1/auth/mfa/status", cookies: rotated)).Body.GetProperty("remainingRecoveryCodes").GetInt32().Should().Be(8);
        (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: cookies)).Body.GetProperty("authenticated").GetBoolean().Should().BeFalse();

        var challenged = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: $$"""{"email":"{{email}}","password":"{{password}}"}""");
        challenged.Body.GetProperty("mfaRequired").GetBoolean().Should().BeTrue();
        challenged.Body.GetProperty("user").ValueKind.Should().Be(JsonValueKind.Null);
        var pending = Cookies(challenged.Response);
        pending.Should().NotContainKey("forge_session");
        var token = challenged.Body.GetProperty("mfaChallengeToken").GetString()!;

        var wrong = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: pending, json: $$"""{"challengeToken":"{{token}}","recoveryCode":"AAAAA-BBBBB"}""");
        wrong.Status.Should().Be(HttpStatusCode.Unauthorized);
        var done = await SendAsync(
            HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: pending, json: $$"""{"challengeToken":"{{token}}","recoveryCode":"{{codes[0].ToLowerInvariant()}}"}""");
        done.Status.Should().Be(HttpStatusCode.OK);
        done.Body.GetProperty("user").GetProperty("id").GetString().Should().Be(userId);
        Cookies(done.Response).Should().ContainKey("forge_session");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@u AND action='auth.mfa_recovery_used'", null, ("u", userId))).Should().Be(1);
        var replay = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: pending, json: $$"""{"challengeToken":"{{token}}","recoveryCode":"{{codes[1]}}"}""");
        replay.Status.Should().Be(HttpStatusCode.Unauthorized);

        var (ownerToken, _, _) = await database.CreateSessionAsync("owner");
        using var reset = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/users/{userId}/mfa-reset");
        var stepUp = await _client.SendAsync(reset.WithSessionAndCsrf(ownerToken).Json("{}"));
        stepUp.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await stepUp.Content.ReadAsStringAsync()).Should().Contain("step-up-required");
    }

    [Fact]
    public async Task Accounts_are_created_listed_updated_disabled_and_reset()
    {
        var (owner, ownerId, branch) = await database.CreateSessionAsync("owner");
        var create = await SendAsync(
            HttpMethod.Post, "/api/v1/users", token: owner, json: $$"""{"email":"Desk.{{Guid.NewGuid():N}}@Example.com","displayName":"Desk","role":"reception"}""");
        create.Status.Should().Be(HttpStatusCode.Created);
        var user = create.Body.GetProperty("user");
        var id = user.GetProperty("id").GetString()!;
        create.Response.Headers.Location!.ToString().Should().Be($"/api/v1/users/{id}");
        user.GetProperty("email").GetString().Should().StartWith("desk.");
        user.GetProperty("branchIds").EnumerateArray().Select(b => b.GetString()).Should().Equal(branch);
        create.Body.GetProperty("temporaryPassword").GetString().Should().StartWith("Tmp!").And.HaveLength(20);
        var duplicate = await SendAsync(HttpMethod.Post, "/api/v1/users", token: owner, json: $$"""{"email":"{{user.GetProperty("email").GetString()}}","displayName":"D","role":"reception"}""");
        Detail(duplicate.Body).Should().Be("A user with this email already exists.");

        // Seeded rows use now() (microseconds); Forge writes millisecond timestamps, which keyset cursors rely on.
        await database.ExecuteAsync("UPDATE forge.users SET created_at=date_trunc('milliseconds',created_at) WHERE id=@u", ("u", ownerId));
        var list = await SendAsync(HttpMethod.Get, "/api/v1/users?limit=1", token: owner);
        list.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        var next = list.Body.GetProperty("nextCursor").GetString()!;
        var page2 = await SendAsync(HttpMethod.Get, $"/api/v1/users?limit=1&cursor={Uri.EscapeDataString(next)}", token: owner);
        new[] { list.Body.GetProperty("items")[0], page2.Body.GetProperty("items")[0] }.Select(u => u.GetProperty("id").GetString()).Should().BeEquivalentTo(id, ownerId);
        page2.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);

        var missingVersion = await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"displayName":"Front desk"}""");
        missingVersion.Status.Should().Be((HttpStatusCode)428);
        var patched = await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"displayName":"Front desk","role":"trainer"}""", ifMatch: "\"1\"");
        patched.Body.GetProperty("role").GetString().Should().Be("trainer");
        patched.Body.GetProperty("version").GetInt32().Should().Be(2);
        patched.Response.Headers.ETag!.Tag.Should().Be("\"2\"");

        (await SendAsync(HttpMethod.Put, $"/api/v1/users/{id}/status", token: owner, json: """{"status":"disabled"}""")).Body.GetProperty("status").GetString().Should().Be("disabled");
        (await SendAsync(HttpMethod.Put, $"/api/v1/users/{id}/status", token: owner, json: """{"status":"active"}""")).Body.GetProperty("status").GetString().Should().Be("active");
        (await SendAsync(HttpMethod.Put, $"/api/v1/users/{id}/status", token: owner, json: """{"status":"gone"}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var lastOwner = await SendAsync(HttpMethod.Put, $"/api/v1/users/{ownerId}/status", token: owner, json: """{"status":"disabled"}""");
        Code(lastOwner.Body).Should().Be("last-owner");

        var reset = await SendAsync(HttpMethod.Post, $"/api/v1/users/{id}/reset-password", token: owner);
        var temporary = reset.Body.GetProperty("temporaryPassword").GetString()!;
        _goTrue.PasswordOf(user.GetProperty("email").GetString()!).Should().Be(temporary);
        (await database.ScalarAsync<bool>("SELECT must_change_password AND NOT auth_change_pending FROM forge.users WHERE id=@u", null, ("u", id))).Should().BeTrue();

        var sessions = await SendAsync(HttpMethod.Get, $"/api/v1/users/{ownerId}/sessions", token: owner);
        sessions.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        var revokeMissing = await SendAsync(HttpMethod.Post, $"/api/v1/users/{ownerId}/sessions/nope/revoke", token: owner);
        Detail(revokeMissing.Body).Should().Be("Session not found.");

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        var forbidden = await SendAsync(HttpMethod.Post, "/api/v1/users", token: manager, json: """{"email":"m@example.com","displayName":"M","role":"owner"}""");
        Detail(forbidden.Body).Should().Be("Managers cannot create Owner or Manager accounts.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/users/{ownerId}/sessions", token: manager)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Switching_branch_requires_an_assignment_except_for_owners()
    {
        var (owner, ownerId, _) = await database.CreateSessionAsync("owner");
        var other = await database.SeedBranchAsync($"Other {Guid.NewGuid():N}", isDefault: false);
        var switched = await SendAsync(HttpMethod.Post, "/api/v1/auth/switch-branch", token: owner, json: $$"""{"branchId":"{{other}}"}""");
        switched.Body.GetProperty("branchId").GetString().Should().Be(other);
        switched.Body.GetProperty("currency").GetString().Should().Be("INR");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.user_branches WHERE user_id=@u AND branch_id=@b", null, ("u", ownerId), ("b", other))).Should().Be(1);

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        var denied = await SendAsync(HttpMethod.Post, "/api/v1/auth/switch-branch", token: desk, json: $$"""{"branchId":"{{other}}"}""");
        Detail(denied.Body).Should().Be("You do not have access to the selected branch.");
        var missing = await SendAsync(HttpMethod.Post, "/api/v1/auth/switch-branch", token: desk, json: """{"branchId":"br_missing"}""");
        Detail(missing.Body).Should().Be("Branch not found.");
    }

    /// <summary>A seeded user whose identity the fake GoTrue knows.</summary>
    private async Task<(string Email, string Password, string UserId)> AccountAsync(string role)
    {
        var email = $"login.{Guid.NewGuid():N}@example.com";
        const string password = "Seeded-Password-42";
        var authUserId = _goTrue.AddUser(email, password);
        var (_, userId, _) = await database.CreateSessionAsync(role, authUserId: authUserId);
        await database.ExecuteAsync("UPDATE forge.users SET email=@e WHERE id=@u", ("e", email), ("u", userId));
        return (email, password, userId);
    }

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> SendAsync(
        HttpMethod method, string path, string? token = null, IReadOnlyDictionary<string, string>? cookies = null, string? json = null, string? ifMatch = null)
    {
        using var request = new HttpRequestMessage(method, path);
        var jar = new Dictionary<string, string>(cookies ?? new Dictionary<string, string>(), StringComparer.Ordinal);
        if (token is not null)
        {
            jar["forge_session"] = token;
        }

        if (method != HttpMethod.Get)
        {
            var csrf = AppSecret.NewToken();
            jar["forge_csrf"] = csrf;
            request.Headers.Add("X-CSRF-TOKEN", Secret.Sign($"csrf:{csrf}"));
            request.Json(json ?? "{}");
        }

        if (jar.Count > 0)
        {
            request.Headers.Add("Cookie", string.Join("; ", jar.Select(c => $"{c.Key}={c.Value}")));
        }

        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone(), response);
    }

    /// <summary>Cookies the response sets (deleted ones are left out).</summary>
    private static Dictionary<string, string> Cookies(HttpResponseMessage response)
    {
        var jar = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var header in response.Headers.TryGetValues("Set-Cookie", out var values) ? values : [])
        {
            var pair = header.Split(';')[0];
            var separator = pair.IndexOf('=', StringComparison.Ordinal);
            var value = pair[(separator + 1)..];
            if (value.Length > 0 && !header.Contains("Max-Age=0", StringComparison.OrdinalIgnoreCase)
                && !header.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase))
            {
                jar[pair[..separator]] = value;
            }
        }

        return jar;
    }

    /// <summary>RFC 6238 code for the current 30-second step plus <paramref name="offset"/>.</summary>
    private static string Totp(string base32, int offset)
    {
        const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        var bits = string.Concat(base32.Select(c => Convert.ToString(alphabet.IndexOf(c, StringComparison.Ordinal), 2).PadLeft(5, '0')));
        var key = Enumerable.Range(0, bits.Length / 8).Select(i => Convert.ToByte(bits.Substring(i * 8, 8), 2)).ToArray();
        var message = new byte[8];
        BinaryPrimitives.WriteInt64BigEndian(message, (DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30) + offset);
#pragma warning disable CA5350 // RFC 6238 TOTP is defined on HMAC-SHA1.
        var mac = HMACSHA1.HashData(key, message);
#pragma warning restore CA5350
        var code = (BinaryPrimitives.ReadInt32BigEndian(mac.AsSpan(mac[^1] & 15)) & 0x7fff_ffff) % 1_000_000;
        return code.ToString("D6", System.Globalization.CultureInfo.InvariantCulture);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];
}
