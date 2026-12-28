using System.Net;
using System.Text.Json;
using Forge.Modules.Workspaces.Application;

namespace Forge.IntegrationTests.Api.Modules.Workspaces;

/// <summary>
/// One request opens a page, restating page-includes.ts and workspaces.ts: every included part runs its own endpoint with
/// its own role rule (a refused part is null, not "unavailable"), the page's own errors and headers stay as they were, and
/// only the page's own list of names is accepted.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class WorkspacesTests(ApiDatabase database) : IAsyncLifetime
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

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> GetAsync(string path, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path).WithSession(token);
        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone(), response);
    }

    [Fact]
    public void What_a_page_can_include_is_the_list_the_contract_names()
    {
        var paths = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contract", "openapi.json"))).RootElement.GetProperty("paths");
        var documented = new Dictionary<string, string>();
        foreach (var path in paths.EnumerateObject())
        {
            if (path.Value.TryGetProperty("get", out var get) && get.TryGetProperty("parameters", out var parameters)
                && parameters.EnumerateArray().FirstOrDefault(p => p.TryGetProperty("name", out var n) && n.GetString() == "include") is { ValueKind: JsonValueKind.Object } include)
            {
                documented[path.Name["/api/v1".Length..]] = string.Join(',', include.GetProperty("schema").GetProperty("items").GetProperty("enum").EnumerateArray().Select(e => e.GetString()));
            }
        }

        PageIncludes.ByPath.ToDictionary(p => p.Key, p => string.Join(',', p.Value.Feeds.Select(feed => feed.Key))).Should().BeEquivalentTo(documented);
    }

    [Fact]
    public async Task Overview_runs_each_part_under_its_own_role_rule()
    {
        const string page = "/api/v1/overview?include=insights,renewals,classes,audit";
        var owner = await database.SeedSessionAsync();
        var full = await GetAsync(page, owner.RawToken);
        full.Status.Should().Be(HttpStatusCode.OK, full.Body.ToString());
        full.Body.TryGetProperty("outstandingMinor", out _).Should().BeTrue("the page's own body stays where it was");
        var included = full.Body.GetProperty("included");
        foreach (var key in new[] { "insights", "renewals", "classes", "audit" })
        {
            included.GetProperty(key).ValueKind.Should().NotBe(JsonValueKind.Null, key);
        }

        included.GetProperty("unavailable").GetArrayLength().Should().Be(0);
        included.GetProperty("insights").GetProperty("period").GetString().Should().Be("30d");

        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var desk = (await GetAsync(page, reception.RawToken)).Body.GetProperty("included");
        desk.GetProperty("audit").ValueKind.Should().Be(JsonValueKind.Null);
        desk.GetProperty("unavailable").GetArrayLength().Should().Be(0);

        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer" });
        (await GetAsync(page, trainer.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        foreach (var name in new[] { "alerts", "plans,alerts", "", "/plans" })
        {
            var refused = await GetAsync("/api/v1/overview?include=" + name, owner.RawToken);
            refused.Status.Should().Be(HttpStatusCode.BadRequest, name);
            refused.Body.GetProperty("detail").GetString().Should().Be("Invalid include.");
        }
    }

    /// <summary>A line for the page's own fields, one for each part and one for what failed (page-stream.ts).</summary>
    [Theory]
    [InlineData("/session?include=branches,preferences,overview", "branches,preferences,overview")]
    [InlineData("/overview?include=insights,classes,audit", "insights,classes,audit")]
    public async Task The_app_start_and_the_gym_desk_come_part_by_part(string page, string keys)
    {
        var owner = await database.SeedSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1" + page).WithSession(owner.RawToken);
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/json");
        response.Headers.CacheControl!.NoStore.Should().BeTrue();
        var lines = (await response.Content.ReadAsStringAsync()).Split('\n');
        lines[0].Should().EndWith("\"included\":{");
        lines[1..^1].Select(line => JsonDocument.Parse($"{{{line[..^1]}}}").RootElement.EnumerateObject().Single().Name)
            .Should().Equal(keys.Split(','));
        lines[^1].Should().Be("\"unavailable\":[]}}");
    }

    [Theory]
    [InlineData("/session", "branches=/branches", "preferences=/me/preferences", "overview=/overview", "alerts=/alerts", "insights=/insights/summary?period=30d", "renewals=/members?renewalDue=true&limit=10", "classes=/classes")]
    [InlineData("/members?limit=25", "trainers=/trainers", "overview=/overview")]
    [InlineData("/attendance?limit=25", "biometrics=/integrations/biometrics", "members=/members?limit=6")]
    [InlineData("/integrations/biometrics/punches?limit=5", "biometrics=/integrations/biometrics")]
    [InlineData("/classes", "trainers=/trainers")]
    [InlineData("/renewals?window=30", "inactive=/members/inactive?days=14&limit=50")]
    [InlineData("/maintenance", "assets=/assets?limit=200", "staff=/users?limit=100")]
    [InlineData("/shifts?from=2026-12-01T00:00:00.000Z&to=2026-12-20T00:00:00.000Z", "staff=/users?limit=100")]
    public async Task A_page_read_answers_what_its_parts_answer_on_their_own(string page, params string[] parts)
    {
        var owner = await database.SeedSessionAsync();
        var keys = string.Join(',', parts.Select(part => part[..part.IndexOf('=')]));
        var opened = await GetAsync($"/api/v1{page}{(page.Contains('?') ? '&' : '?')}include={keys}", owner.RawToken);
        opened.Status.Should().Be(HttpStatusCode.OK, opened.Body.ToString());
        var included = opened.Body.GetProperty("included");
        included.GetProperty("unavailable").GetArrayLength().Should().Be(0, opened.Body.ToString());
        Steady(opened.Body).Should().Be(Steady((await GetAsync("/api/v1" + page, owner.RawToken)).Body), page);
        foreach (var part in parts)
        {
            var (key, single) = (part[..part.IndexOf('=')], part[(part.IndexOf('=') + 1)..]);
            var alone = await GetAsync("/api/v1" + single, owner.RawToken);
            alone.Status.Should().Be(HttpStatusCode.OK, alone.Body.ToString());
            Steady(included.GetProperty(key)).Should().Be(Steady(alone.Body), $"{page}: {key}");
        }
    }

    [Fact]
    public async Task Enroll_and_pay_opens_with_plans_and_trainers()
    {
        var owner = await database.SeedSessionAsync();
        var opened = await GetAsync("/api/v1/enroll/workspace", owner.RawToken);
        opened.Status.Should().Be(HttpStatusCode.OK, opened.Body.ToString());
        opened.Body.GetProperty("unavailable").GetArrayLength().Should().Be(0);
        opened.Body.GetProperty("plans").ValueKind.Should().NotBe(JsonValueKind.Null);
        opened.Body.GetProperty("trainers").ValueKind.Should().NotBe(JsonValueKind.Null);
        opened.Body.GetProperty("member").ValueKind.Should().Be(JsonValueKind.Null);
        (await GetAsync("/api/v1/enroll/workspace?x=1", owner.RawToken)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    /// <summary>The body without what changes by itself between two reads.</summary>
    private static string Steady(JsonElement body)
    {
        var node = System.Text.Json.Nodes.JsonNode.Parse(body.GetRawText())!;
        if (node is System.Text.Json.Nodes.JsonObject top)
        {
            top.Remove("included");
            top.Remove("csrfToken");
            top.Remove("generatedAt");
            top.Remove("expiresAt");
        }

        return node.ToJsonString();
    }

    [Fact]
    public async Task App_start_gives_a_visitor_only_the_session_and_a_role_only_its_own_parts()
    {
        const string start = "/api/v1/session?include=branches,preferences,overview,alerts";
        using var anonymous = new HttpRequestMessage(HttpMethod.Get, start);
        var response = await _client.SendAsync(anonymous);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Headers.Contains("Set-Cookie").Should().BeTrue("the CSRF cookie belongs to the session read");
        var visitor = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        visitor.GetProperty("authenticated").GetBoolean().Should().BeFalse();
        visitor.TryGetProperty("included", out _).Should().BeFalse();

        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer" });
        var opened = await GetAsync(start, trainer.RawToken);
        opened.Status.Should().Be(HttpStatusCode.OK, opened.Body.ToString());
        opened.Body.GetProperty("authenticated").GetBoolean().Should().BeTrue();
        var included = opened.Body.GetProperty("included");
        included.GetProperty("branches").ValueKind.Should().Be(JsonValueKind.Object);
        included.GetProperty("overview").ValueKind.Should().Be(JsonValueKind.Null);
        included.GetProperty("alerts").ValueKind.Should().Be(JsonValueKind.Null);
        included.GetProperty("unavailable").GetArrayLength().Should().Be(0);
        (await GetAsync("/api/v1/renewals?include=inactive", trainer.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Member_read_keeps_its_ETag_and_its_errors_when_it_includes_more()
    {
        var owner = await database.SeedSessionAsync();
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Work','Space',false,'active',1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "W" + Random.Shared.Next(100000, 999999)));

        const string include = "?include=trainers,plans,biometrics,biometricMappings";
        var member = await GetAsync($"/api/v1/members/{memberId}{include}", owner.RawToken);
        member.Status.Should().Be(HttpStatusCode.OK, member.Body.ToString());
        member.Body.GetProperty("id").GetString().Should().Be(memberId);
        var included = member.Body.GetProperty("included");
        included.GetProperty("trainers").ValueKind.Should().Be(JsonValueKind.Object);
        included.GetProperty("plans").ValueKind.Should().NotBe(JsonValueKind.Null);
        included.GetProperty("biometricMappings").ValueKind.Should().Be(JsonValueKind.Object);
        member.Response.Headers.ETag?.Tag.Should().Be((await GetAsync($"/api/v1/members/{memberId}", owner.RawToken)).Response.Headers.ETag?.Tag);

        var missing = await GetAsync("/api/v1/members/mem_missing" + include, owner.RawToken);
        missing.Status.Should().Be(HttpStatusCode.NotFound);
        missing.Body.GetProperty("detail").GetString().Should().Be("Member not found.");

        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        (await GetAsync($"/api/v1/members/{memberId}{include}", trainer.RawToken)).Status.Should().Be(HttpStatusCode.NotFound);
    }
}
