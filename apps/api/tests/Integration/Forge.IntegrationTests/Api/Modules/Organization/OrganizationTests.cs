using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Organization;

/// <summary>Overview, branches, settings, workspace preferences and the audit log (admin.ts) served by Forge.Modules.Organization.</summary>
[Collection(ApiCollection.Name)]
public sealed class OrganizationTests(ApiDatabase database) : IAsyncLifetime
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

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> SendAsync(
        HttpMethod method, string path, string token, string? json = null, string? ifMatch = null)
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

        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var body = text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone();
        return (response.StatusCode, body, response);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    [Fact]
    public async Task Overview_counts_today_and_rejects_unknown_query_keys()
    {
        var (token, _, branchId) = await database.CreateSessionAsync("reception");
        var (status, body, _) = await SendAsync(HttpMethod.Get, "/api/v1/overview", token);
        status.Should().Be(HttpStatusCode.OK);
        body.GetProperty("branchId").GetString().Should().Be(branchId);
        body.GetProperty("checkInsToday").GetInt32().Should().Be(0);
        body.GetProperty("outstandingMinor").GetDouble().Should().Be(0);
        body.GetProperty("totalBranches").GetInt32().Should().Be(1);
        body.GetProperty("limitations").GetString().Should().Be("As recorded in Forge; not bank-reconciled.");

        (await SendAsync(HttpMethod.Get, "/api/v1/overview?x=1", token)).Status.Should().Be(HttpStatusCode.BadRequest);
        var (trainer, _, _) = await database.CreateSessionAsync("trainer");
        (await SendAsync(HttpMethod.Get, "/api/v1/overview", trainer)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Owner_creates_a_branch_that_copies_preferences_and_lists_it()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"defaultCountryCode":"+91","preferencesJson":"{\"theme\":\"dark\"}"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.OK);
        var name = $"Branch {Guid.NewGuid():N}";

        var badZone = await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name}}","timeZone":"Mars/Base","defaultCountryCode":"+91"}""");
        badZone.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(badZone.Body).Should().Be("Unknown IANA time zone.");
        var badCountry = await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name}}","defaultCountryCode":"IN"}""");
        Detail(badCountry.Body).Should().Be("Invalid default country code.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/branches", token, """{"timeZone":"UTC"}""")).Body)
            .Should().Be("name is required and must be at most 200 characters.");

        var created = await SendAsync(
            HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name}}","timeZone":"europe/london","currency":"gbp","defaultCountryCode":"+44"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var branch = created.Body.GetProperty("branch");
        var newId = branch.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/branches/{newId}");
        branch.GetProperty("timeZone").GetString().Should().Be("Europe/London");
        branch.GetProperty("currency").GetString().Should().Be("GBP");
        branch.GetProperty("financialYearStartMonth").GetInt32().Should().Be(4);
        branch.GetProperty("staffCount").GetInt32().Should().BeGreaterThan(0);

        (await database.ScalarAsync<string>(
            "SELECT value->>'theme' FROM forge.settings WHERE branch_id=@b AND key='workspace_preferences'", null, ("b", newId)))
            .Should().Be("dark");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.settings WHERE branch_id=@b AND key='policies'", null, ("b", newId)))
            .Should().Be(1);

        var duplicate = await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name.ToUpperInvariant()}}","defaultCountryCode":"+91"}""");
        duplicate.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(duplicate.Body).Should().Be("A branch with this name already exists.");

        var list = (await SendAsync(HttpMethod.Get, "/api/v1/branches", token)).Body;
        list.GetProperty("currentBranchId").GetString().Should().Be(branchId);
        var items = list.GetProperty("items").EnumerateArray().ToList();
        items.Single(i => i.GetProperty("id").GetString() == branchId).GetProperty("isCurrent").GetBoolean().Should().BeTrue();
        items.Should().Contain(i => i.GetProperty("id").GetString() == newId);

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        (await SendAsync(HttpMethod.Post, "/api/v1/branches", manager, $$"""{"name":"x{{name}}"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, "/api/v1/branches", manager)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
    }

    [Fact]
    public async Task Settings_require_if_match_and_check_policy_limits()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var (status, body, response) = await SendAsync(HttpMethod.Get, "/api/v1/settings", token);
        status.Should().Be(HttpStatusCode.OK);
        response.Headers.ETag!.Tag.Should().Be("\"1\"");
        body.GetProperty("branch").GetProperty("id").GetString().Should().Be(branchId);
        body.GetProperty("integrations").EnumerateArray().Select(i => i.GetProperty("status").GetString()).Should().AllBe("Not connected");
        body.GetProperty("integrations")[0].GetProperty("missing").GetString().Should().Be("Provider credentials and webhook secret (M5)");

        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"name":"Renamed"}""")).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"name":"Renamed"}""", "\"9\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        var tooLong = await SendAsync(
            HttpMethod.Patch, "/api/v1/settings", token, """{"defaultCountryCode":"+91","policiesJson":"{\"graceDays\":91}"}""", "\"1\"");
        tooLong.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(tooLong.Body).Should().Be("graceDays must be a whole number between 0 and 90.");

        var name = $"Renamed {Guid.NewGuid():N}";
        var updated = await SendAsync(
            HttpMethod.Patch,
            "/api/v1/settings",
            token,
            $$"""{"name":"{{name}}","defaultCountryCode":"+91","policiesJson":"{\"graceDays\":5}","preferencesJson":"{\"density\":\"compact\"}"}""",
            "\"1\"");
        updated.Status.Should().Be(HttpStatusCode.OK);
        updated.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        updated.Body.GetProperty("branch").GetProperty("name").GetString().Should().Be(name);
        updated.Body.GetProperty("policiesJson").GetString().Should().Be("""{"graceDays": 5}""");
        updated.Body.GetProperty("preferencesJson").GetString().Should().Be("""{"density": "compact"}""");
        (await database.ScalarAsync<string>(
                "SELECT metadata->>'changedFields' FROM forge.audit_events WHERE entity_id=@b AND action='settings.updated' ORDER BY occurred_at DESC LIMIT 1",
                null,
                ("b", branchId)))
            .Should().Be("""["name", "defaultCountryCode", "policies", "preferences"]""");

        // Currency is fixed once money has been recorded in it.
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@c,'Cur','Lock',true,'active',1,now());
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES ('inv_' || md5(random()::text),@b,@m,@n,current_date,current_date,'open',1000,'INR',1,'seed',now());
            """,
            ("m", memberId), ("b", branchId), ("c", "C" + Random.Shared.Next(100000, 999999)), ("n", "INV-C" + Random.Shared.Next(100000, 999999)));
        var currency = await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"currency":"USD"}""", "\"2\"");
        currency.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(currency.Body).Should().Be("Currency cannot change after invoices or payments are recorded.");

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        (await SendAsync(HttpMethod.Get, "/api/v1/settings", manager)).Status.Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", manager, "{}", "\"2\"")).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Settings_save_the_invoice_profile_that_every_session_reads_from_branches()
    {
        var authUserId = Guid.NewGuid();
        var (token, _, branchId) = await database.CreateSessionAsync(authUserId: authUserId);
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var initial = await SendAsync(HttpMethod.Get, "/api/v1/settings", token);
        var branch = initial.Body.GetProperty("branch");
        branch.GetProperty("address").ValueKind.Should().Be(JsonValueKind.Null);
        branch.GetProperty("upiVpa").ValueKind.Should().Be(JsonValueKind.Null);
        branch.GetProperty("upiPayeeName").ValueKind.Should().Be(JsonValueKind.Null);

        // The seeded branch has no valid country code yet, which PATCH /settings checks first.
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"defaultCountryCode":"+91"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.OK);

        var invalid = await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"upiVpa":"not-a-upi-id"}""", "\"2\"");
        invalid.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(invalid.Body).Should().Be("Invalid UPI ID.");
        var tooLong = await SendAsync(
            HttpMethod.Patch, "/api/v1/settings", token, $$"""{"address":"{{new string('x', 501)}}","upiVpa":"bad"}""", "\"2\"");
        Detail(tooLong.Body).Should().Be("address is required and must be at most 500 characters.");
        Detail((await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"upiVpa":42}""", "\"2\"")).Body)
            .Should().Be("upiVpa is required and must be at most 255 characters.");

        // Who receives the QR payments is the Owner's to confirm, with their own password.
        var unconfirmed = await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"upiVpa":"forgegym@okaxis"}""", "\"2\"");
        unconfirmed.Status.Should().Be(HttpStatusCode.Forbidden);
        unconfirmed.Body.GetProperty("type").GetString().Should().EndWith("/step-up-required");
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"upiVpa":"forgegym@okaxis","currentPassword":"wrong"}""", "\"2\""))
            .Status.Should().Be(HttpStatusCode.Forbidden);

        var saved = await SendAsync(
            HttpMethod.Patch,
            "/api/v1/settings",
            token,
            """{"address":" 12 MG Road, Pune ","upiVpa":"forgegym@okaxis","upiPayeeName":"Forge Gym","unknown":1,"currentPassword":"correct horse"}""",
            "\"2\"");
        saved.Status.Should().Be(HttpStatusCode.OK);
        var savedBranch = saved.Body.GetProperty("branch");
        savedBranch.GetProperty("address").GetString().Should().Be("12 MG Road, Pune");
        savedBranch.GetProperty("upiVpa").GetString().Should().Be("forgegym@okaxis");
        savedBranch.GetProperty("upiPayeeName").GetString().Should().Be("Forge Gym");
        (await database.ScalarAsync<string>(
                "SELECT metadata->>'changedFields' FROM forge.audit_events WHERE entity_id=@b AND action='settings.updated' ORDER BY occurred_at DESC LIMIT 1",
                null,
                ("b", branchId)))
            .Should().Be("""["address", "upiVpa", "upiPayeeName"]""");

        // Sending the saved payee back is not a change, so it needs no password.
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"upiVpa":"forgegym@okaxis","upiPayeeName":"Forge Gym"}""", "\"3\""))
            .Status.Should().Be(HttpStatusCode.OK);

        // Absent fields keep their value; a blank string clears one.
        var cleared = await SendAsync(
            HttpMethod.Patch, "/api/v1/settings", token, """{"upiPayeeName":"  ","currentPassword":"correct horse"}""", "\"4\"");
        cleared.Body.GetProperty("branch").GetProperty("upiVpa").GetString().Should().Be("forgegym@okaxis");
        cleared.Body.GetProperty("branch").GetProperty("upiPayeeName").ValueKind.Should().Be(JsonValueKind.Null);

        var branches = await SendAsync(HttpMethod.Get, "/api/v1/branches", token);
        var current = branches.Body.GetProperty("items").EnumerateArray().Single(b => b.GetProperty("id").GetString() == branchId);
        current.GetProperty("address").GetString().Should().Be("12 MG Road, Pune");
        current.GetProperty("upiVpa").GetString().Should().Be("forgegym@okaxis");
        current.GetProperty("upiPayeeName").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task Renaming_a_branch_refuses_a_name_another_branch_has()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var taken = $"Taken {Guid.NewGuid():N}";
        (await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{taken}}","defaultCountryCode":"+91"}""")).Status
            .Should().Be(HttpStatusCode.Created);

        var refused = await SendAsync(
            HttpMethod.Patch, "/api/v1/settings", token, $$"""{"name":"{{taken.ToUpperInvariant()}}","defaultCountryCode":"+91"}""", "\"1\"");
        refused.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(refused.Body).Should().Be("A branch with this name already exists.");

        // Its own name in another case is not a duplicate.
        var own = $"Own {Guid.NewGuid():N}";
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, $$"""{"name":"{{own}}","defaultCountryCode":"+91"}""", "\"1\"")).Status
            .Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, $$"""{"name":"{{own.ToUpperInvariant()}}"}""", "\"2\"")).Status
            .Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<string>("SELECT name FROM forge.branches WHERE id=@b", null, ("b", branchId))).Should().Be(own.ToUpperInvariant());
    }

    [Theory]
    [InlineData("reception", true)]
    [InlineData("trainer", false)]
    [InlineData("member", false)]
    public async Task Branch_counts_are_for_the_desk_and_only_when_asked(string role, bool visible)
    {
        var (token, _, _) = await database.CreateSessionAsync(role);
        var plain = (await SendAsync(HttpMethod.Get, "/api/v1/branches", token)).Body.GetProperty("items")[0];
        plain.TryGetProperty("activeMembers", out _).Should().BeFalse("the shell reads this list on every page load");
        plain.TryGetProperty("staffCount", out _).Should().BeFalse();
        var branch = (await SendAsync(HttpMethod.Get, "/api/v1/branches?counts=true", token)).Body.GetProperty("items")[0];
        branch.TryGetProperty("activeMembers", out _).Should().Be(visible);
        branch.TryGetProperty("staffCount", out _).Should().Be(visible);
        branch.TryGetProperty("address", out _).Should().BeTrue("invoices print it");
    }

    [Fact]
    public async Task Personal_preferences_override_and_reset_to_the_branch_default()
    {
        var (token, userId, branchId) = await database.CreateSessionAsync("reception");
        var initial = (await SendAsync(HttpMethod.Get, "/api/v1/me/preferences", token)).Body;
        initial.GetProperty("hasPersonalOverride").GetBoolean().Should().BeFalse();
        initial.GetProperty("preferencesJson").GetString().Should().Be("{}");
        initial.GetProperty("branchId").GetString().Should().Be(branchId);
        (await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"preferencesJson":"{}"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.Forbidden);

        var invalid = await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"[1]"}""");
        Detail(invalid.Body).Should().Be("preferencesJson must be a valid JSON object.");

        var saved = await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"{\"theme\":\"light\"}"}""");
        saved.Body.GetProperty("userId").GetString().Should().Be(userId);
        saved.Body.GetProperty("branchPreferencesJson").GetString().Should().Be("{}");
        saved.Body.GetProperty("preferencesJson").GetString().Should().Be("""{"theme": "light"}""", "the save answers with what a read returns");
        var mine = (await SendAsync(HttpMethod.Get, "/api/v1/me/preferences", token)).Body;
        mine.GetProperty("hasPersonalOverride").GetBoolean().Should().BeTrue();
        mine.GetProperty("branchPreferencesJson").GetString().Should().Be("{}");

        var reset = await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":null}""");
        reset.Body.GetProperty("hasPersonalOverride").GetBoolean().Should().BeFalse();
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE branch_id=@b AND action IN ('preferences.user_updated','preferences.user_reset')",
            null,
            ("b", branchId))).Should().Be(2);
    }

    [Fact]
    public async Task Audit_log_filters_pages_and_is_owner_only()
    {
        var (token, userId, _) = await database.CreateSessionAsync();
        await SendAsync(HttpMethod.Patch, "/api/v1/settings", token, """{"defaultCountryCode":"+91","preferencesJson":"{}"}""", "\"1\"");
        await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"{}"}""");

        var first = (await SendAsync(HttpMethod.Get, "/api/v1/audit?limit=1", token)).Body;
        first.GetProperty("items")[0].GetProperty("action").GetString().Should().Be("preferences.user_updated");
        first.GetProperty("items")[0].GetProperty("actorUserId").GetString().Should().Be(userId);
        var cursor = first.GetProperty("nextCursor").GetString()!;
        var second = (await SendAsync(HttpMethod.Get, $"/api/v1/audit?limit=1&cursor={Uri.EscapeDataString(cursor)}", token)).Body;
        second.GetProperty("items")[0].GetProperty("action").GetString().Should().Be("settings.updated");

        (await SendAsync(HttpMethod.Get, "/api/v1/audit?entity=branch", token)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        (await SendAsync(HttpMethod.Get, "/api/v1/audit?q=USER_UPDATED", token)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/audit?from=2026-02-30", token)).Body).Should().Be("Invalid from. Use YYYY-MM-DD.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/audit?entity=user&cursor={Uri.EscapeDataString(cursor)}", token)).Status
            .Should().Be(HttpStatusCode.BadRequest);

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        (await SendAsync(HttpMethod.Get, "/api/v1/audit", manager)).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
