using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Workspaces;

/// <summary>
/// Composed screen reads served by Forge.Modules.Workspaces, restating workspaces.ts: every feed runs its own endpoint
/// with its own role rule (forbidden optional feeds are null, not "unavailable"), a required feed's error fails the
/// response, feed headers stay on the feed, and the workspace accepts no query parameters.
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
    public async Task Overview_workspace_runs_each_feed_under_its_own_role_rule()
    {
        var owner = await database.SeedSessionAsync();
        var full = await GetAsync("/api/v1/overview/workspace", owner.RawToken);
        full.Status.Should().Be(HttpStatusCode.OK, full.Body.ToString());
        foreach (var key in new[] { "overview", "insights", "renewals", "openInvoices", "classes", "plans", "audit" })
        {
            full.Body.GetProperty(key).ValueKind.Should().NotBe(JsonValueKind.Null, key);
        }

        full.Body.GetProperty("unavailable").GetArrayLength().Should().Be(0);
        full.Body.GetProperty("insights").GetProperty("period").GetString().Should().Be("30d");
        full.Response.Headers.ETag.Should().BeNull();
        full.Response.Headers.Location.Should().BeNull();

        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var desk = await GetAsync("/api/v1/overview/workspace", reception.RawToken);
        desk.Status.Should().Be(HttpStatusCode.OK);
        desk.Body.GetProperty("audit").ValueKind.Should().Be(JsonValueKind.Null);
        desk.Body.GetProperty("unavailable").GetArrayLength().Should().Be(0);

        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer" });
        (await GetAsync("/api/v1/overview/workspace", trainer.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await GetAsync("/api/v1/overview/workspace?x=1", owner.RawToken)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Member_workspace_fails_with_its_required_feed_and_soft_fails_the_rest()
    {
        var owner = await database.SeedSessionAsync();
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Work','Space',false,'active',1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "W" + Random.Shared.Next(100000, 999999)));

        var workspace = await GetAsync($"/api/v1/members/{memberId}/workspace", owner.RawToken);
        workspace.Status.Should().Be(HttpStatusCode.OK, workspace.Body.ToString());
        workspace.Body.GetProperty("member").GetProperty("id").GetString().Should().Be(memberId);
        workspace.Body.GetProperty("trainers").ValueKind.Should().Be(JsonValueKind.Object);
        workspace.Body.GetProperty("plans").ValueKind.Should().NotBe(JsonValueKind.Null);
        workspace.Response.Headers.ETag.Should().BeNull();

        var missing = await GetAsync("/api/v1/members/mem_missing/workspace", owner.RawToken);
        missing.Status.Should().Be(HttpStatusCode.NotFound);
        missing.Body.GetProperty("detail").GetString().Should().Be("Member not found.");

        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        (await GetAsync($"/api/v1/members/{memberId}/workspace", trainer.RawToken)).Status.Should().Be(HttpStatusCode.NotFound);
    }
}
