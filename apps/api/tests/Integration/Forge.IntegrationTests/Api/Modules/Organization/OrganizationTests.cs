using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Organization;

/// <summary>Overview, branches, settings, workspace preferences and the audit log (admin.ts) served by Forge.Modules.Organization.</summary>
[Collection(ApiCollection.Name)]
public sealed class OrganizationTests(ApiDatabase database) : IAsyncLifetime
{
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection);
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
        await SendAsync(HttpMethod.Put, "/api/v1/preferences", token, """{"preferencesJson":"{\"theme\":\"dark\"}"}""");
        var name = $"Branch {Guid.NewGuid():N}";

        var badZone = await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name}}","timeZone":"Mars/Base","defaultCountryCode":"+91"}""");
        badZone.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(badZone.Body).Should().Be("Unknown IANA time zone.");
        var badCountry = await SendAsync(HttpMethod.Post, "/api/v1/branches", token, $$"""{"name":"{{name}}"}""");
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
    public async Task Personal_preferences_override_and_reset_to_the_branch_default()
    {
        var (token, userId, branchId) = await database.CreateSessionAsync("reception");
        var initial = (await SendAsync(HttpMethod.Get, "/api/v1/me/preferences", token)).Body;
        initial.GetProperty("hasPersonalOverride").GetBoolean().Should().BeFalse();
        initial.GetProperty("preferencesJson").GetString().Should().Be("{}");
        (await SendAsync(HttpMethod.Get, "/api/v1/preferences", token)).Body.GetProperty("branchId").GetString().Should().Be(branchId);
        (await SendAsync(HttpMethod.Put, "/api/v1/preferences", token, """{"preferencesJson":"{}"}""")).Status.Should().Be(HttpStatusCode.Forbidden);

        var invalid = await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"[1]"}""");
        Detail(invalid.Body).Should().Be("preferencesJson must be a valid JSON object.");

        var saved = await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"{\"theme\":\"light\"}"}""");
        saved.Body.GetProperty("userId").GetString().Should().Be(userId);
        saved.Body.GetProperty("preferencesJson").GetString().Should().Be("""{"theme":"light"}""");
        var mine = (await SendAsync(HttpMethod.Get, "/api/v1/me/preferences", token)).Body;
        mine.GetProperty("hasPersonalOverride").GetBoolean().Should().BeTrue();
        mine.GetProperty("branchPreferencesJson").GetString().Should().Be("{}");

        var reset = await SendAsync(HttpMethod.Delete, "/api/v1/me/preferences", token);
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
        await SendAsync(HttpMethod.Put, "/api/v1/preferences", token, """{"preferencesJson":"{}"}""");
        await SendAsync(HttpMethod.Put, "/api/v1/me/preferences", token, """{"preferencesJson":"{}"}""");

        var first = (await SendAsync(HttpMethod.Get, "/api/v1/audit?limit=1", token)).Body;
        first.GetProperty("items")[0].GetProperty("action").GetString().Should().Be("preferences.user_updated");
        first.GetProperty("items")[0].GetProperty("actorUserId").GetString().Should().Be(userId);
        var cursor = first.GetProperty("nextCursor").GetString()!;
        var second = (await SendAsync(HttpMethod.Get, $"/api/v1/audit?limit=1&cursor={Uri.EscapeDataString(cursor)}", token)).Body;
        second.GetProperty("items")[0].GetProperty("action").GetString().Should().Be("preferences.updated");

        (await SendAsync(HttpMethod.Get, "/api/v1/audit?entity=branch", token)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        (await SendAsync(HttpMethod.Get, "/api/v1/audit?q=USER_UPDATED", token)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/audit?from=2026-02-30", token)).Body).Should().Be("Invalid from. Use YYYY-MM-DD.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/audit?entity=user&cursor={Uri.EscapeDataString(cursor)}", token)).Status
            .Should().Be(HttpStatusCode.BadRequest);

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        (await SendAsync(HttpMethod.Get, "/api/v1/audit", manager)).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
