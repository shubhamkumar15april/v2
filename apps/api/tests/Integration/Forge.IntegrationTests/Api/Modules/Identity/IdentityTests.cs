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
        await ResetSignInLimitAsync();
    }

    /// <summary>Every test client shares one address, which may sign in ten times a minute.</summary>
    private Task ResetSignInLimitAsync() => database.ExecuteAsync("DELETE FROM forge.auth_throttles");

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
        var status = await SendAsync(HttpMethod.Get, "/api/v1/session");
        status.Body.GetProperty("initialized").GetBoolean().Should().BeTrue();
        status.Body.GetProperty("authenticated").GetBoolean().Should().BeFalse();
        status.Body.GetProperty("mfa").ValueKind.Should().Be(JsonValueKind.Null);
        status.Body.GetProperty("branchCurrency").ValueKind.Should().Be(JsonValueKind.Null);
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
        session.Body.GetProperty("branchCurrency").GetString().Should().Be("INR");
        session.Body.GetProperty("branchTimeZone").GetString().Should().NotBeNullOrEmpty();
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

        var unconfirmed = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", cookies: cookies, json: "{}");
        Code(unconfirmed.Body).Should().Be("step-up-required", "an unattended session must not enrol a stranger's authenticator");
        var setup = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", cookies: cookies, json: StepUp);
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
        (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: rotated)).Body.GetProperty("mfa").GetProperty("remainingRecoveryCodes").GetInt32().Should().Be(8);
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
    public async Task One_replaces_ones_recovery_codes_and_turns_mfa_off_with_the_password_and_a_code()
    {
        var (email, password, userId) = await AccountAsync("manager");
        var login = $$"""{"email":"{{email}}","password":"{{password}}"}""";
        var first = Cookies((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login)).Response);
        (await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/disable", cookies: first, json: StepUp)).Status.Should().Be(HttpStatusCode.Conflict, "it is not on yet");
        var secret = (await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", cookies: first, json: StepUp)).Body.GetProperty("secretBase32").GetString()!;
        var enabled = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", cookies: first, json: $$"""{"code":"{{Totp(secret, 0)}}"}""");
        var codes = enabled.Body.GetProperty("recoveryCodes").EnumerateArray().Select(c => c.GetString()!).ToList();
        var cookies = Cookies(enabled.Response);

        Code((await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/recovery-codes", cookies: cookies, json: StepUp)).Body).Should().Be("mfa-step-up-required");
        var renewed = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/recovery-codes", cookies: cookies, json: WithCode(codes[0]));
        var fresh = renewed.Body.GetProperty("recoveryCodes").EnumerateArray().Select(c => c.GetString()!).ToList();
        fresh.Should().HaveCount(8).And.NotIntersectWith(codes);
        (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: cookies)).Body.GetProperty("mfa").GetProperty("remainingRecoveryCodes").GetInt32().Should().Be(8);

        (await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/disable", cookies: cookies, json: WithCode(codes[1]))).Status.Should().Be(HttpStatusCode.Forbidden, "an earlier code");
        var off = await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/disable", cookies: cookies, json: WithCode(fresh[0]));
        off.Status.Should().Be(HttpStatusCode.OK);
        off.Body.GetProperty("enabled").GetBoolean().Should().BeFalse();
        (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: cookies)).Body.GetProperty("authenticated").GetBoolean().Should().BeFalse("the session went on under a new cookie");
        var mfa = (await SendAsync(HttpMethod.Get, "/api/v1/session", cookies: Cookies(off.Response))).Body.GetProperty("mfa");
        mfa.GetProperty("mfaEnabled").GetBoolean().Should().BeFalse();
        mfa.GetProperty("remainingRecoveryCodes").GetInt32().Should().Be(0);
        await ResetSignInLimitAsync();
        (await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login)).Body.GetProperty("mfaRequired").GetBoolean().Should().BeFalse();
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@u AND action IN ('auth.mfa_disabled','auth.mfa_recovery_codes_replaced')", null, ("u", userId)))
            .Should().Be(2);

        static string WithCode(string recoveryCode) => $$"""{"currentPassword":"Seeded-Password-42","recoveryCode":"{{recoveryCode}}"}""";
    }

    [Fact]
    public async Task Wrong_mfa_codes_count_toward_the_account_lock_and_survive_a_new_challenge()
    {
        var (email, password, userId) = await AccountAsync("owner");
        var login = $$"""{"email":"{{email}}","password":"{{password}}"}""";
        var cookies = Cookies((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login)).Response);
        var secret = (await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", cookies: cookies, json: StepUp)).Body.GetProperty("secretBase32").GetString()!;
        (await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", cookies: cookies, json: $$"""{"code":"{{Totp(secret, 0)}}"}"""))
            .Status.Should().Be(HttpStatusCode.OK);

        for (var attempt = 1; attempt <= 4; attempt++)
        {
            await ResetSignInLimitAsync();

            // The right password again: it must not reset the count of wrong codes.
            var challenged = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login);
            var token = challenged.Body.GetProperty("mfaChallengeToken").GetString();
            var wrong = await SendAsync(
                HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: Cookies(challenged.Response),
                json: $$"""{"challengeToken":"{{token}}","recoveryCode":"AAAAA-BBBBB"}""");
            wrong.Status.Should().Be(HttpStatusCode.Unauthorized);
            (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE id=@u", null, ("u", userId))).Should().Be(attempt);
        }

        await ResetSignInLimitAsync();
        var last = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login);
        var lastToken = last.Body.GetProperty("mfaChallengeToken").GetString();
        await SendAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: Cookies(last.Response), json: $$"""{"challengeToken":"{{lastToken}}","recoveryCode":"AAAAA-BBBBB"}""");
        (await database.ScalarAsync<bool>("SELECT locked_until > now() FROM forge.users WHERE id=@u", null, ("u", userId))).Should().BeTrue();

        // Locked: the right code no longer completes the open challenge.
        var locked = await SendAsync(
            HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: Cookies(last.Response), json: $$"""{"challengeToken":"{{lastToken}}","code":"{{Totp(secret, 1)}}"}""");
        locked.Status.Should().Be(HttpStatusCode.Unauthorized);

        // A completed sign-in clears the count.
        await database.ExecuteAsync("UPDATE forge.users SET locked_until=NULL,failed_login_count=3 WHERE id=@u", ("u", userId));
        var done = await SendAsync(
            HttpMethod.Post, "/api/v1/auth/mfa/challenge", cookies: Cookies(last.Response), json: $$"""{"challengeToken":"{{lastToken}}","code":"{{Totp(secret, 1)}}"}""");
        done.Status.Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE id=@u", null, ("u", userId))).Should().Be(0);
    }

    [Fact]
    public async Task Accounts_are_created_listed_updated_disabled_and_reset()
    {
        var (owner, ownerId, branch) = await SignedInAsync("owner");
        var unconfirmed = await SendAsync(
            HttpMethod.Post, "/api/v1/users", token: owner, json: """{"email":"d@example.com","displayName":"Desk","role":"reception"}""");
        Code(unconfirmed.Body).Should().Be("step-up-required");
        var create = await SendAsync(
            HttpMethod.Post, "/api/v1/users", token: owner,
            json: $$"""{"email":"Desk.{{Guid.NewGuid():N}}@Example.com","displayName":"Desk","role":"reception","currentPassword":"Seeded-Password-42"}""");
        create.Status.Should().Be(HttpStatusCode.Created);
        var user = create.Body.GetProperty("user");
        var id = user.GetProperty("id").GetString()!;
        create.Response.Headers.Location!.ToString().Should().Be($"/api/v1/users/{id}");
        user.GetProperty("email").GetString().Should().StartWith("desk.");
        user.GetProperty("branchIds").EnumerateArray().Select(b => b.GetString()).Should().Equal(branch);
        create.Body.GetProperty("temporaryPassword").GetString().Should().StartWith("Tmp!").And.HaveLength(20);
        create.Body.GetProperty("temporaryPasswordExpiresAt").GetString().Should().EndWith("Z");
        var duplicate = await SendAsync(HttpMethod.Post, "/api/v1/users", token: owner, json: $$"""{"email":"{{user.GetProperty("email").GetString()}}","displayName":"D","role":"reception","currentPassword":"Seeded-Password-42"}""");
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
        var roleOnly = await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"role":"trainer"}""", ifMatch: "\"1\"");
        Code(roleOnly.Body).Should().Be("step-up-required");
        var patched = await SendAsync(
            HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"displayName":"Front desk","role":"trainer","currentPassword":"Seeded-Password-42"}""", ifMatch: "\"1\"");
        patched.Body.GetProperty("role").GetString().Should().Be("trainer");
        patched.Body.GetProperty("version").GetInt32().Should().Be(2);
        patched.Response.Headers.ETag!.Tag.Should().Be("\"2\"");

        var staffSession = await database.SeedSessionForAsync(id);
        var disabled = await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"status":"disabled"}""", ifMatch: "\"2\"");
        disabled.Body.GetProperty("status").GetString().Should().Be("disabled");
        disabled.Body.GetProperty("displayName").GetString().Should().Be("Front desk", "disabling alone keeps the other fields");
        (await database.ScalarAsync<bool>("SELECT revoked_at IS NOT NULL FROM forge.sessions WHERE id=@s", null, ("s", staffSession))).Should().BeTrue();
        (await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"status":"active"}""", ifMatch: "\"2\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        (await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"status":"active"}""", ifMatch: "\"3\"")).Body.GetProperty("status").GetString().Should().Be("active");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/users/{id}", token: owner, json: """{"status":"gone"}""", ifMatch: "\"4\"")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@u AND action IN ('user.disabled','user.enabled')", null, ("u", id))).Should().Be(2);
        var lastOwner = await SendAsync(HttpMethod.Patch, $"/api/v1/users/{ownerId}", token: owner, json: """{"status":"disabled"}""", ifMatch: "\"1\"");
        Code(lastOwner.Body).Should().Be("last-owner");

        Code((await SendAsync(HttpMethod.Put, $"/api/v1/users/{id}/branches", token: owner, json: $$"""{"branchIds":["{{branch}}"]}""", ifMatch: "\"4\"")).Body)
            .Should().Be("step-up-required");
        Code((await SendAsync(HttpMethod.Post, $"/api/v1/users/{id}/reset-password", token: owner, json: "{}")).Body).Should().Be("step-up-required");
        var reset = await SendAsync(HttpMethod.Post, $"/api/v1/users/{id}/reset-password", token: owner, json: StepUp);
        var temporary = reset.Body.GetProperty("temporaryPassword").GetString()!;
        _goTrue.PasswordOf(user.GetProperty("email").GetString()!).Should().Be(temporary);
        (await database.ScalarAsync<bool>("SELECT must_change_password AND NOT auth_change_pending FROM forge.users WHERE id=@u", null, ("u", id))).Should().BeTrue();

        // A temporary password works for 72 hours; after that only a reset helps, and a wrong one learns nothing.
        var deadline = reset.Body.GetProperty("temporaryPasswordExpiresAt").GetString()!;
        DateTimeOffset.Parse(deadline, System.Globalization.CultureInfo.InvariantCulture).Should().BeCloseTo(DateTimeOffset.UtcNow.AddHours(72), TimeSpan.FromMinutes(5));
        var waiting = await SendAsync(HttpMethod.Get, "/api/v1/users", token: owner);
        waiting.Body.GetProperty("items").EnumerateArray().Single(u => u.GetProperty("id").GetString() == id)
            .GetProperty("temporaryPasswordExpiresAt").GetString().Should().Be(deadline);
        await database.ExecuteAsync("UPDATE forge.users SET temporary_password_expires_at=now()-interval '1 second' WHERE id=@u", ("u", id));
        var login = JsonSerializer.Serialize(new { email = user.GetProperty("email").GetString(), password = temporary });
        var expired = await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login);
        expired.Status.Should().Be(HttpStatusCode.Forbidden);
        Code(expired.Body).Should().Be("temporary-password-expired");
        Detail(expired.Body).Should().Be("This temporary password has expired. Ask your gym to reset your password.");
        var guess = JsonSerializer.Serialize(new { email = user.GetProperty("email").GetString(), password = "not the password" });
        Code((await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: guess)).Body).Should().Be("invalid-credentials");
        await database.ExecuteAsync("UPDATE forge.users SET must_change_password=false WHERE id=@u", ("u", id));
        (await SendAsync(HttpMethod.Post, "/api/v1/auth/login", json: login)).Status.Should().Be(HttpStatusCode.OK, "a password of their own has no deadline");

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
    public async Task Guessing_the_password_inside_a_session_locks_the_account_and_ends_the_session()
    {
        var (manager, managerId, _) = await SignedInAsync("manager");
        const string guess = """{"currentPassword":"not the password"}""";
        for (var attempt = 1; attempt <= 4; attempt++)
        {
            // Both ways to try a password count together.
            var wrong = attempt % 2 == 0
                ? await SendAsync(HttpMethod.Post, "/api/v1/users/x/reset-password", token: manager, json: guess)
                : await SendAsync(
                    HttpMethod.Post, "/api/v1/auth/change-password", token: manager,
                    json: """{"currentPassword":"not the password","newPassword":"Correct-Horse-Battery-9"}""");
            wrong.Status.Should().Be(HttpStatusCode.Forbidden);
            Detail(wrong.Body).Should().Be(attempt % 2 == 0 ? "Password verification failed." : "Current password is incorrect.");
            (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE id=@u", null, ("u", managerId))).Should().Be(attempt);
        }

        // A right answer clears the count, so honest typing mistakes never add up.
        var right = await SendAsync(HttpMethod.Post, "/api/v1/users/x/reset-password", token: manager, json: StepUp);
        right.Status.Should().Be(HttpStatusCode.NotFound);
        (await database.ScalarAsync<int>("SELECT failed_login_count FROM forge.users WHERE id=@u", null, ("u", managerId))).Should().Be(0);

        await database.ExecuteAsync("UPDATE forge.users SET failed_login_count=4 WHERE id=@u", ("u", managerId));
        (await SendAsync(HttpMethod.Post, "/api/v1/users/x/reset-password", token: manager, json: guess)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, "/api/v1/users", token: manager)).Status.Should().Be(HttpStatusCode.Unauthorized, "the fifth wrong answer ends the session");
        (await database.ScalarAsync<string>(
            "SELECT revoke_reason FROM forge.sessions WHERE id=@s", null, ("s", AppSecret.Hash(manager)))).Should().Be("step_up_locked");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@u AND action='auth.step_up_failed'", null, ("u", managerId))).Should().Be(5);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@u AND action='auth.step_up_failed' AND metadata->>'locked'='true'", null, ("u", managerId))).Should().Be(1);

        // Another open session of the locked account cannot continue the guessing, not even with the right password.
        await database.SeedSessionForAsync(managerId, AppSecret.Hash("second-session-token-second-session-token-1"));
        foreach (var body in new[] { guess, StepUp })
        {
            var locked = await SendAsync(HttpMethod.Post, "/api/v1/users/x/reset-password", token: "second-session-token-second-session-token-1", json: body);
            locked.Status.Should().Be(HttpStatusCode.TooManyRequests);
            Detail(locked.Body).Should().Be("Too many incorrect attempts. Try again in 15 minutes.");
            locked.Response.Headers.RetryAfter!.Delta.Should().Be(TimeSpan.FromMinutes(15));
        }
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

    private const string StepUp = """{"currentPassword":"Seeded-Password-42"}""";

    /// <summary>A session of a seeded user whose password (<see cref="StepUp"/>) the fake GoTrue knows.</summary>
    private async Task<(string Token, string UserId, string BranchId)> SignedInAsync(string role)
    {
        var email = $"step.{Guid.NewGuid():N}@example.com";
        var session = await database.CreateSessionAsync(role, authUserId: _goTrue.AddUser(email, "Seeded-Password-42"));
        await database.ExecuteAsync("UPDATE forge.users SET email=@e WHERE id=@u", ("e", email), ("u", session.Item2));
        return session;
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
    internal static string Totp(string base32, int offset)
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
