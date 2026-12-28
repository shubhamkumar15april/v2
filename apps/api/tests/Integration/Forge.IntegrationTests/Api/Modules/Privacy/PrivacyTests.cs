using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Privacy;

/// <summary>
/// Retention, legal holds and member privacy exports served by Forge.Modules.Privacy, restating privacy.ts: owner
/// step-up (password, TOTP with replay guard, recovery codes), the database throttle, CSV downloads and branch scoping.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PrivacyTests(ApiDatabase database) : IAsyncLifetime
{
    private readonly FakePasswordVerifier _passwords = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, services: s => s.AddSingleton<IPasswordVerifier>(_passwords));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response, string Text)> SendAsync(
        HttpMethod method, string path, string token, string? json = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (method == HttpMethod.Get)
        {
            request.WithSession(token);
        }
        else
        {
            request.WithSessionAndCsrf(token).Json(json ?? "{}");
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var body = text.Length == 0 || !(response.Content.Headers.ContentType?.MediaType ?? string.Empty).Contains("json", StringComparison.Ordinal)
            ? default
            : JsonDocument.Parse(text).RootElement.Clone();
        return (response.StatusCode, body, response, text);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private async Task<(string Token, string UserId, string BranchId, Guid AuthUserId)> OwnerAsync(string role = "owner")
    {
        var authUserId = Guid.NewGuid();
        var (token, userId, branchId) = await database.CreateSessionAsync(role, authUserId: authUserId);
        _passwords.Accept("correct horse", authUserId);
        return (token, userId, branchId, authUserId);
    }

    /// <summary>A member with no memberships and <paramref name="assessments"/> live assessments: a retention candidate.</summary>
    private async Task<string> SeedCandidateAsync(string branchId, string userId, string code, int assessments = 2)
    {
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Asha','Rao',@phone,NULL,false,'active',1,now())
            """,
            ("m", memberId), ("b", branchId), ("code", code), ("phone", "+9198" + Random.Shared.Next(10000000, 99999999)));
        for (var i = 0; i < assessments; i++)
        {
            await database.ExecuteAsync(
                """
                WITH consent AS (
                  INSERT INTO forge.consents (id,branch_id,member_id,purpose,granted_at,evidence_note,recorded_by,created_at)
                  VALUES (@c,@b,@m,'health_data',now(),'Form',@u,now()))
                INSERT INTO forge.assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,notes,consent_id,created_at)
                VALUES (@a,@b,@m,'2020-01-01',@u,'{"weightKg":70}','note',@c,now())
                """,
                ("c", "con_" + Guid.NewGuid().ToString("N")),
                ("a", "asm_" + Guid.NewGuid().ToString("N")), ("b", branchId), ("m", memberId), ("u", userId));
        }

        return memberId;
    }

    [Fact]
    public async Task Retention_list_legal_hold_and_confirm_delete_follow_privacy_ts()
    {
        var owner = await OwnerAsync();
        var held = await SeedCandidateAsync(owner.BranchId, owner.UserId, "M2");
        var due = await SeedCandidateAsync(owner.BranchId, owner.UserId, "M1", assessments: 3);

        var list = await SendAsync(HttpMethod.Get, "/api/v1/retention/due", owner.Token);
        list.Status.Should().Be(HttpStatusCode.OK);
        list.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("memberId").GetString()).Should().Equal(due, held);
        var first = list.Body.GetProperty("items")[0];
        first.EnumerateObject().Select(p => p.Name).Should().Equal("memberId", "memberCode", "displayName", "lastMembershipEndDate", "assessmentCount", "hasLegalHold");
        first.GetProperty("displayName").GetString().Should().Be("Asha Rao");
        first.GetProperty("lastMembershipEndDate").ValueKind.Should().Be(JsonValueKind.Null);
        first.GetProperty("assessmentCount").GetInt32().Should().Be(3);

        var noReason = await SendAsync(HttpMethod.Post, "/api/v1/retention/legal-holds", owner.Token, $$"""{"memberId":"{{held}}"}""");
        Detail(noReason.Body).Should().Be("reason is required and must be at most 500 characters.");
        var unknown = await SendAsync(HttpMethod.Post, "/api/v1/retention/legal-holds", owner.Token, """{"memberId":"mem_none","reason":"Dispute"}""");
        unknown.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(unknown.Body).Should().Be("Member not found.");
        var hold = await SendAsync(HttpMethod.Post, "/api/v1/retention/legal-holds", owner.Token, $$"""{"memberId":"{{held}}","reason":"Dispute"}""");
        hold.Status.Should().Be(HttpStatusCode.Created);
        hold.Response.Headers.Location!.ToString().Should().Be("/api/v1/retention/due");
        hold.Body.GetProperty("id").GetString().Should().StartWith("lh_");
        hold.Body.GetProperty("active").GetBoolean().Should().BeTrue();
        (await SendAsync(HttpMethod.Get, "/api/v1/retention/due", owner.Token)).Body.GetProperty("items")[1].GetProperty("hasLegalHold").GetBoolean().Should().BeTrue();

        var none = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, """{"memberIds":[]}""");
        Detail(none.Body).Should().Be("Select between 1 and 1000 members.");
        var noPassword = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, $$"""{"memberIds":["{{due}}"]}""");
        noPassword.Status.Should().Be(HttpStatusCode.Forbidden);
        Code(noPassword.Body).Should().Be("step-up-required");
        Detail(noPassword.Body).Should().Be("Enter your current Owner password to authorize this sensitive action.");
        var wrong = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, $$"""{"memberIds":["{{due}}"],"currentPassword":"nope"}""");
        Code(wrong.Body).Should().Be("invalid-credentials");
        Detail(wrong.Body).Should().Be("Owner password verification failed.");
        _passwords.Unavailable = true;
        var down = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, $$"""{"memberIds":["{{due}}"],"currentPassword":"correct horse"}""");
        down.Status.Should().Be(HttpStatusCode.ServiceUnavailable);
        Code(down.Body).Should().Be("auth-unavailable");
        _passwords.Unavailable = false;

        var wiped = await SendAsync(
            HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, $$"""{"memberIds":["{{due}}","{{held}}","{{due}}"],"currentPassword":"correct horse"}""");
        wiped.Status.Should().Be(HttpStatusCode.OK);
        wiped.Body.GetRawText().Should().Be("""{"wipedAssessmentCount":3}""");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.assessments WHERE member_id=@m AND deleted_at IS NOT NULL AND measures='{}' AND notes IS NULL", null, ("m", due))).Should().Be(3);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.assessments WHERE member_id=@m AND deleted_at IS NULL", null, ("m", held))).Should().Be(2);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.privacy_action_tombstones WHERE target_id=@m AND action_type='retention_wipe_assessments' AND reason_code='retention_3y_policy'", null, ("m", due))).Should().Be(1);
        (await database.ScalarAsync<string>(
            "SELECT metadata->>'wipedCount' FROM forge.audit_events WHERE action='retention.assessments_deleted' AND entity_id=@m", null, ("m", due))).Should().Be("3");
        (await database.ScalarAsync<string>(
            "SELECT metadata->>'scopeAction' FROM forge.audit_events WHERE action='auth.step_up_verified' AND entity_id=@u", null, ("u", owner.UserId))).Should().Be("retention.confirm_delete");
    }

    [Fact]
    public async Task Confirm_delete_writes_one_tombstone_and_one_audit_row_per_wiped_member()
    {
        // Architecture review AR-05: the tombstones are written in one statement; each member still gets its own row.
        var owner = await OwnerAsync();
        var members = new List<string>();
        for (var i = 0; i < 3; i++)
        {
            members.Add(await SeedCandidateAsync(owner.BranchId, owner.UserId, $"B{i}", assessments: i + 1));
        }

        var ids = string.Join(",", members.Select(m => $"\"{m}\""));
        var wiped = await SendAsync(
            HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, $$"""{"memberIds":[{{ids}}],"currentPassword":"correct horse"}""");
        wiped.Status.Should().Be(HttpStatusCode.OK);
        wiped.Body.GetRawText().Should().Be("""{"wipedAssessmentCount":6}""");

        for (var i = 0; i < members.Count; i++)
        {
            (await database.ScalarAsync<long>(
                "SELECT count(*) FROM forge.privacy_action_tombstones WHERE branch_id=@b AND target_type='member' AND target_id=@m AND created_by=@u AND action_type='retention_wipe_assessments' AND reason_code='retention_3y_policy' AND effective_at=created_at",
                null, ("b", owner.BranchId), ("m", members[i]), ("u", owner.UserId))).Should().Be(1);
            (await database.ScalarAsync<string>(
                "SELECT metadata->>'wipedCount' FROM forge.audit_events WHERE action='retention.assessments_deleted' AND entity_id=@m", null, ("m", members[i]))).Should().Be((i + 1).ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        (await database.ScalarAsync<long>(
            "SELECT count(DISTINCT id) FROM forge.privacy_action_tombstones WHERE id LIKE 'tmb\\_%' AND target_id = ANY(@ms)", null, ("ms", members.ToArray()))).Should().Be(3);
    }

    [Fact]
    public async Task Step_up_with_mfa_needs_a_fresh_totp_or_an_unused_recovery_code()
    {
        var owner = await OwnerAsync();
        var member = await SeedCandidateAsync(owner.BranchId, owner.UserId, "M9", assessments: 1);
        const string secret = "JBSWY3DPEHPK3PXP";
        var envelope = _factory.Services.GetRequiredService<MfaSecretProtector>().Protect(secret, owner.UserId);
        await database.ExecuteAsync(
            """
            UPDATE forge.users SET mfa_enabled=true WHERE id=@u;
            INSERT INTO forge.mfa_credentials (id,user_id,secret_base32,created_at,verified_at) VALUES (@c,@u,@s,now(),now());
            INSERT INTO forge.mfa_recovery_codes (id,user_id,code_hash,created_at) VALUES (@r,@u,@h,now());
            """,
            ("u", owner.UserId), ("c", "mfa_" + Guid.NewGuid().ToString("N")), ("s", envelope), ("r", "mrc_" + Guid.NewGuid().ToString("N")),
            ("h", AppSecret.Hash("ABCD-EFGH")));
        string Body(string extra) => $$"""{"memberIds":["{{member}}"],"currentPassword":"correct horse"{{extra}}}""";

        var noCode = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body(string.Empty));
        Code(noCode.Body).Should().Be("mfa-step-up-required");
        Detail(noCode.Body).Should().Be("Enter your 6-digit authenticator code (or a recovery code) to authorize this action.");
        var badCode = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body(""","totpCode":"000000" """.TrimEnd()));
        Detail(badCode.Body).Should().BeOneOf("Invalid authenticator code.", "Wait for the next 30-second authenticator code and retry.");

        var step = SystemClock.Instance.GetCurrentInstant().ToUnixTimeMilliseconds() / 30_000;
        var code = Totp.Code(Totp.DecodeBase32(secret), step);
        var ok = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body($$""","mfaCode":" {{code}} " """.TrimEnd()));
        ok.Status.Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<string>(
            "SELECT metadata->>'totpStep' FROM forge.audit_events WHERE action='auth.mfa_verified' AND entity_id=@u", null, ("u", owner.UserId))).Should().Be(step.ToString(System.Globalization.CultureInfo.InvariantCulture));
        var replay = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body($$""","totpCode":"{{code}}" """.TrimEnd()));
        Detail(replay.Body).Should().Be("Wait for the next 30-second authenticator code and retry.");

        var recovery = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body(""","recoveryCode":"abcd-efgh" """.TrimEnd()));
        recovery.Status.Should().Be(HttpStatusCode.OK);
        var reused = await SendAsync(HttpMethod.Post, "/api/v1/retention/confirm-delete", owner.Token, Body(""","recoveryCode":"ABCD-EFGH" """.TrimEnd()));
        Detail(reused.Body).Should().Be("Invalid MFA recovery code.");
    }

    [Fact]
    public async Task Privacy_export_is_a_branch_scoped_one_hour_csv_link()
    {
        var owner = await OwnerAsync();
        var member = await SeedCandidateAsync(owner.BranchId, owner.UserId, "=1+1", assessments: 0);

        var missing = await SendAsync(HttpMethod.Post, "/api/v1/members/mem_none/privacy-export", owner.Token);
        Detail(missing.Body).Should().Be("Member not found.");
        var created = await SendAsync(HttpMethod.Post, $"/api/v1/members/{member}/privacy-export", owner.Token);
        created.Status.Should().Be(HttpStatusCode.Created);
        var token = created.Body.GetProperty("token").GetString()!;
        token.Should().HaveLength(43);
        created.Body.GetProperty("id").GetString().Should().StartWith("expf_");
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/privacy-exports/{token}");
        var expires = InstantPattern(created.Body.GetProperty("expiresAt").GetString()!);
        (expires - SystemClock.Instance.GetCurrentInstant()).TotalMinutes.Should().BeInRange(58, 61);

        var download = await SendAsync(HttpMethod.Get, $"/api/v1/privacy-exports/{token}", owner.Token);
        download.Status.Should().Be(HttpStatusCode.OK);
        download.Response.Content.Headers.ContentType!.ToString().Should().Be("text/csv; charset=utf-8");
        download.Response.Content.Headers.ContentDisposition!.ToString().Should().Be($"attachment; filename=\"forge-member-privacy-{member}.csv\"");
        var lines = download.Text.Split("\r\n");
        lines[0].Should().Be("\"member_code\",\"first_name\",\"last_name\",\"phone\",\"email\",\"status\"");
        lines[1].Should().StartWith("\"'=1+1\",\"Asha\",\"Rao\",\"'+9198").And.EndWith("\",\"\",\"active\"");
        lines[2].Should().BeEmpty();

        var bad = await SendAsync(HttpMethod.Get, "/api/v1/privacy-exports/not-a-token", owner.Token);
        bad.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(bad.Body).Should().Be("Export link expired or unavailable.");
        var other = await OwnerAsync();
        (await SendAsync(HttpMethod.Get, $"/api/v1/privacy-exports/{token}", other.Token)).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Post, $"/api/v1/members/{member}/privacy-export", other.Token)).Status.Should().Be(HttpStatusCode.NotFound);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action='privacy.export_prepared' AND entity_id=@m", null, ("m", member))).Should().Be(1);
    }

    [Fact]
    public async Task Export_creation_is_throttled_to_ten_a_minute_per_user()
    {
        var owner = await OwnerAsync();
        var member = await SeedCandidateAsync(owner.BranchId, owner.UserId, "T1", assessments: 0);
        for (var i = 0; i < 10; i++)
        {
            (await SendAsync(HttpMethod.Post, $"/api/v1/members/{member}/privacy-export", owner.Token)).Status.Should().Be(HttpStatusCode.Created);
        }

        var limited = await SendAsync(HttpMethod.Post, $"/api/v1/members/{member}/privacy-export", owner.Token);
        if (limited.Status == HttpStatusCode.Created)
        {
            // The ten calls straddled a minute boundary; the eleventh lands in a fresh bucket. Try once more.
            for (var i = 0; i < 10 && limited.Status == HttpStatusCode.Created; i++)
            {
                limited = await SendAsync(HttpMethod.Post, $"/api/v1/members/{member}/privacy-export", owner.Token);
            }
        }

        limited.Status.Should().Be(HttpStatusCode.TooManyRequests);
        Code(limited.Body).Should().Be("rate-limit-exceeded");
        Detail(limited.Body).Should().Be("Maximum attempts per minute exceeded. Try again shortly.");
        limited.Response.Headers.RetryAfter!.ToString().Should().Be("60");
    }

    [Fact]
    public async Task Privacy_operations_are_owner_only()
    {
        var manager = await OwnerAsync("manager");
        (await SendAsync(HttpMethod.Get, "/api/v1/retention/due", manager.Token)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Post, "/api/v1/members/mem_x/privacy-export", manager.Token)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    private static Instant InstantPattern(string value) => NodaTime.Text.InstantPattern.ExtendedIso.Parse(value).Value;
}
