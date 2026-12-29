using System.Net;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.IntegrationTests.Database;
using Forge.Modules.Identity.Application;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Identity;

/// <summary>
/// What keeps access safe once people have it, as apps/web/tests/database/access-safety.test.ts checks it in the BFF: the
/// history of sign-ins, messages to the account holder, two-step sign-in that an organization asks for, a second person for
/// larger refunds, roles that end by themselves, and reviews.
/// </summary>
public sealed partial class OrganizationRolesTests
{
    private const string Stranger = "203.0.113.7";
    private readonly FakeRelay _relay = new();

    [Fact]
    public async Task Sign_ins_are_kept_with_where_they_came_from()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var stranger = new Person(_http, "stranger", string.Empty, string.Empty) { From = Stranger };
        (await stranger.SendAsync("POST", "/auth/login", Json(("email", desk.Email), ("password", "not-it-at-all")))).Status.Should().Be(HttpStatusCode.Unauthorized);

        var activity = (await desk.OkAsync("GET", "/me/account")).GetProperty("activity");
        activity[0].GetProperty("action").GetString().Should().Be("auth.sign_in_failed");
        activity[0].GetProperty("ipAddress").GetString().Should().Be(Stranger);
        activity[0].GetProperty("locked").GetBoolean().Should().BeFalse();
        activity[0].GetProperty("byMe").GetBoolean().Should().BeFalse();
        activity[1].GetProperty("action").GetString().Should().Be("auth.signed_in");
        activity[1].GetProperty("method").GetString().Should().Be("password");
        activity[1].GetProperty("byMe").GetBoolean().Should().BeTrue();

        var entry = (await _head.OkAsync("GET", "/audit?q=sign_in_failed")).GetProperty("items")[0];
        entry.GetProperty("ipAddress").GetString().Should().Be(Stranger);
        entry.GetProperty("branchName").GetString().Should().StartWith("Main");
        entry.GetProperty("actorUserId").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task A_locked_account_is_told_to_its_holder_and_the_management()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var visitor = Visitor();
        for (var attempt = 0; attempt < 8; attempt++)
        {
            await ForgetAttemptsAsync();
            await visitor.SendAsync("POST", "/auth/login", Json(("email", desk.Email), ("password", "not-it-at-all")));
        }

        var alert = (await _head.OkAsync("GET", "/alerts")).GetProperty("accountSecurity");
        Strings(alert.GetProperty("items"), "personName").Should().Contain("desk");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.reminder_jobs WHERE user_id=@u AND payload_json->>'event'='auth.locked'", null, ("u", desk.UserId))).Should().Be(1);
    }

    [Fact]
    public async Task The_management_is_told_who_became_an_Owner_by_accepting_an_invitation()
    {
        var invited = await InviteAsync(_head, "new-owner", "owner", _main);
        var token = invited.Body.GetProperty("token").GetString()!;
        var visitor = Visitor();
        var code = await JoinCodeAsync(visitor, token, "new-owner");
        await visitor.OkAsync("POST", "/auth/invitations/accept", Json(("token", token), ("password", Password), ("code", code)));

        var alert = (await _head.OkAsync("GET", "/alerts")).GetProperty("accountSecurity");
        var item = alert.GetProperty("items").EnumerateArray().Single(row => row.GetProperty("personName").GetString() == "new-owner");
        item.GetProperty("action").GetString().Should().Be("role.assigned");
        item.GetProperty("role").GetString().Should().Be("owner");
    }

    [Fact]
    public async Task Invitations_are_emailed_through_the_branchs_gateway_and_say_so()
    {
        (await InviteAsync(_head, "no-gateway", "reception", _main)).Body.GetProperty("emailed").GetBoolean().Should().BeFalse();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.provider_connectors
              (branch_id,category,provider,config_json,endpoint_url,secret_ciphertext,enabled,version,updated_by,updated_at,created_at)
            VALUES (@b,'messaging','relay','{}','https://relay.example.test/send','cipher',true,1,@u,now(),now())
            """,
            ("b", _main), ("u", _head.UserId));

        var invited = (await InviteAsync(_head, "mailed", "reception", _main)).Body;
        invited.GetProperty("emailed").GetBoolean().Should().BeTrue();
        var token = invited.GetProperty("token").GetString()!;
        var message = JsonDocument.Parse(_relay.Bodies.Should().ContainSingle().Subject).RootElement;
        message.GetProperty("recipient").GetString().Should().Be(Email("mailed"));
        message.GetProperty("templateKey").GetString().Should().Be("staff_invitation");
        message.GetProperty("payload").GetProperty("link").GetString().Should().Contain(token);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.reminder_jobs WHERE payload_json::text LIKE '%'||@t||'%'", null, ("t", token)))
            .Should().Be(0, "its secret is kept nowhere");
    }

    [Fact]
    public async Task A_second_person_approves_refunds_above_the_limit()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        (await RulesAsync(_head, "{" + Limit("refund", 50_000) + "}")).Status.Should().Be(HttpStatusCode.Forbidden, "it needs the password");
        (await RulesAsync(owner, WithPassword(Limit()))).Status.Should().Be(HttpStatusCode.Forbidden);
        (await RulesAsync(_head, WithPassword(Limit("refund", 50_000)))).Body.GetProperty("limits")[0].GetProperty("aboveMinor").GetInt64().Should().Be(50_000);
        var member = $"mem_{_suffix}";
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
              VALUES (@m,@b,@m,'Asha','Rao','active',1,now(),false);
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
              SELECT @m||'_'||n,@b,@m,100000,'INR','cash',now(),@u,now() FROM generate_series(1,3) n;
            """,
            ("m", member), ("b", _main), ("u", owner.UserId));
        Task<Answer> RefundAsync(int payment, int amount) => owner.SendAsync(
            "POST", $"/payments/{member}_{payment}/refunds", WithPassword($"\"amountMinor\":{amount},\"reason\":\"Left the city\",\"deallocations\":[]"));
        static Task<Answer> DecideAsync(Person by, JsonElement request, string json) =>
            by.SendAsync("POST", $"/refund-requests/{request.GetProperty("id").GetString()}/decision", json);
        var approve = WithPassword("\"decision\":\"approve\"");
        const string decline = """{"decision":"decline"}""";
        async Task<long> RefundedAsync(int payment) => (await _head.OkAsync("GET", $"/payments/{member}_{payment}")).GetProperty("refundedMinor").GetInt64();

        (await RefundAsync(1, 40_000)).Status.Should().Be(HttpStatusCode.Created, "small enough");
        var second = await RefundAsync(2, 20_000);
        second.Status.Should().Be(HttpStatusCode.Accepted, "together with the first one it is too much for one person");
        second.Body.GetProperty("status").GetString().Should().Be("awaiting_approval");
        second.Body.GetProperty("requestedByName").GetString().Should().Be("owner");
        second.Body.TryGetProperty("requestedByMe", out _).Should().BeFalse();
        Code((await RefundAsync(2, 10_000)).Body).Should().Be("refund-in-progress");
        (await RefundedAsync(2)).Should().Be(0);

        (await owner.OkAsync("GET", "/alerts")).GetProperty("approvals").GetProperty("count").GetInt32().Should().Be(0, "not their own to approve");
        var waiting = (await _head.OkAsync("GET", "/alerts")).GetProperty("approvals").GetProperty("items")[0];
        waiting.GetProperty("id").GetString().Should().Be(second.Body.GetProperty("id").GetString());
        waiting.GetProperty("amountMinor").GetInt64().Should().Be(20_000);

        (await DecideAsync(owner, second.Body, approve)).Status.Should().Be(HttpStatusCode.Forbidden, "their own");
        (await DecideAsync(_head, second.Body, """{"decision":"approve"}""")).Status.Should().Be(HttpStatusCode.Forbidden, "without a password");
        var approved = await DecideAsync(_head, second.Body, approve);
        approved.Body.GetProperty("status").GetString().Should().Be("processed");
        approved.Body.GetProperty("decidedByName").GetString().Should().Be("head");
        Code((await DecideAsync(_head, second.Body, approve)).Body).Should().Be("refund-decided");
        (await RefundedAsync(2)).Should().Be(20_000);
        (await owner.OkAsync("GET", $"/payments/{member}_2")).GetProperty("refundRequests")[0].GetProperty("requestedByMe").GetBoolean().Should().BeTrue();
        (await database.ScalarAsync<string>("SELECT created_by||' '||approved_by FROM forge.refunds WHERE payment_id=@p", null, ("p", $"{member}_2")))
            .Should().Be($"{owner.UserId} {_head.UserId}");

        (await DecideAsync(owner, (await RefundAsync(3, 60_000)).Body, decline)).Body.GetProperty("status").GetString().Should().Be("declined", "taken back");
        (await DecideAsync(_head, (await RefundAsync(3, 60_000)).Body, decline)).Body.GetProperty("status").GetString().Should().Be("declined");
        (await RefundedAsync(3)).Should().Be(0);
        await RulesAsync(_head, WithPassword(Limit()));
        (await RefundAsync(3, 60_000)).Status.Should().Be(HttpStatusCode.Created, "no limit");
    }

    [Fact]
    public async Task A_role_ends_after_its_last_day_and_at_once()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var row = await AssignmentAsync(desk);
        string Day(int offset) => DateTime.UtcNow.AddDays(offset).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        (await PatchAsync(row, WithPassword($"\"lastDay\":\"{Day(-3)}\""))).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await PatchAsync(row, $$"""{"lastDay":"{{Day(5)}}"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await PatchAsync(row, WithPassword($"\"lastDay\":\"{Day(5)}\""))).Body.GetProperty("expiresAt").GetString().Should().StartWith(Day(5));

        await desk.OkAsync("GET", "/members");
        await database.ExecuteAsync("UPDATE forge.role_assignments SET expires_at=now()-interval '1 second' WHERE id=@i", ("i", row.GetProperty("id").GetString()!));
        (await desk.SendAsync("GET", "/members")).Status.Should().Be(HttpStatusCode.Forbidden, "before the job has run");
        await using (var scope = await _factory.Services.CreateSystemScopeAsync())
        {
            await scope.ServiceProvider.GetServices<IRecurringTask>().Single(t => t.Id == ExpiredRolesTask.JobId).RunAsync(CancellationToken.None);
        }

        (await desk.SendAsync("GET", "/members")).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await _head.OkAsync("GET", "/audit?q=role.expired")).GetProperty("items")[0].GetProperty("actorUserId").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task A_role_is_due_for_review_after_90_days_until_somebody_confirms_it()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        async Task<List<string?>> DueAsync() => Strings((await _head.OkAsync("GET", "/role-assignments?review=due")).GetProperty("items"), "displayName");
        (await DueAsync()).Should().BeEmpty();
        var row = await AssignmentAsync(desk);
        await database.ExecuteAsync("UPDATE forge.role_assignments SET created_at=now()-interval '91 days' WHERE id=@i", ("i", row.GetProperty("id").GetString()!));
        (await DueAsync()).Should().Equal("desk");
        (await PatchAsync(row, """{"reviewed":true}""")).Body.GetProperty("reviewedAt").ValueKind.Should().Be(JsonValueKind.String);
        (await DueAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task The_log_of_every_branch_shows_only_where_one_may_read_it()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        await database.ExecuteAsync(
            """
            INSERT INTO forge.audit_events (id,occurred_at,actor_role,action,entity_type,entity_id,branch_id,request_id,metadata)
            VALUES ('aud_'||@n,now(),'system','test.north','branch',@n,@n,'t','{}')
            """,
            ("n", _north));
        async Task<HashSet<string?>> BranchesAsync(Person by, string scope) =>
            [.. Strings((await by.OkAsync("GET", $"/audit?limit=100{scope}")).GetProperty("items"), "branchId")];
        (await BranchesAsync(_head, "&scope=organization")).Should().BeEquivalentTo([_main, _north]);
        (await BranchesAsync(owner, "&scope=organization")).Should().BeEquivalentTo([_main]);
        (await BranchesAsync(owner, string.Empty)).Should().BeEquivalentTo([_main]);
        (await owner.SendAsync("GET", "/audit?scope=everything")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task The_people_who_run_the_organization_need_two_step_sign_in_once_its_Head_asks_for_it()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        const string on = "\"requireTwoStep\":true";
        Code((await RulesAsync(_head, WithPassword(on))).Body).Should().Be("two-step-first");
        var codes = await ProtectAsync(_head);
        (await RulesAsync(_head, WithPassword(on))).Status.Should().Be(HttpStatusCode.Forbidden, "the password alone");
        (await RulesAsync(_head, WithPassword($"{on},\"recoveryCode\":\"{codes[0]}\""))).Body.GetProperty("requireTwoStep").GetBoolean().Should().BeTrue();
        (await _head.OkAsync("GET", "/organization")).GetProperty("withoutTwoStep").GetInt32().Should().Be(1);

        async Task<bool> MustSetUpAsync(Person person) => (await person.OkAsync("GET", "/session")).GetProperty("twoStepSetupRequired").GetBoolean();
        (await MustSetUpAsync(owner)).Should().BeTrue();
        var refused = await owner.SendAsync("GET", "/members");
        refused.Status.Should().Be(HttpStatusCode.Forbidden);
        Code(refused.Body).Should().Be("two-step-setup-required");
        (await owner.OkAsync("GET", "/me/account")).GetProperty("twoStepRequired").GetBoolean().Should().BeTrue();
        (await MustSetUpAsync(desk)).Should().BeFalse("the desk is not asked");
        await desk.OkAsync("GET", "/members");

        var own = await ProtectAsync(owner);
        (await MustSetUpAsync(owner)).Should().BeFalse();
        await owner.OkAsync("GET", "/members");
        Code((await owner.SendAsync("POST", "/auth/mfa/disable", WithPassword($"\"recoveryCode\":\"{own[0]}\""))).Body).Should().Be("two-step-required");
    }

    private static string WithPassword(string fields) => $$"""{{{fields}},"currentPassword":"{{Password}}"}""";

    private async Task<Answer> RulesAsync(Person by, string json) =>
        await by.SendAsync("PATCH", "/organization", json, (await _head.OkAsync("GET", "/organization")).GetProperty("version").GetInt32());

    private Task<Answer> PatchAsync(JsonElement row, string json) =>
        _head.SendAsync("PATCH", $"/role-assignments/{row.GetProperty("id").GetString()}", json, row.GetProperty("version").GetInt32());

    private static async Task<List<string?>> ProtectAsync(Person person)
    {
        var secret = (await person.OkAsync("POST", "/auth/mfa/setup", Json(("currentPassword", Password)))).GetProperty("secretBase32").GetString()!;
        var done = await person.OkAsync("POST", "/auth/mfa/verify", Json(("code", IdentityTests.Totp(secret, 0))));
        return [.. done.GetProperty("recoveryCodes").EnumerateArray().Select(c => c.GetString())];
    }

    private sealed class FakeRelay : IProviderConnectivity
    {
        public List<string> Bodies { get; } = [];

        public string ProtectSecret(string plaintext, string aad) => plaintext;

        public string UnprotectSecret(string ciphertext, string aad) => "relay-secret";

        public string MaskSecret(string plaintext) => "****";

        public string NormalizeEndpoint(string rawUrl) => rawUrl;

        public string AssertStrongSecret(string secret, int minLength, string label) => secret;

        public string Redact(string raw, IEnumerable<string> secrets) => raw;

        public Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken)
        {
            Bodies.Add(delivery.Body);
            return Task.FromResult<string?>("dlv_1");
        }
    }
}
