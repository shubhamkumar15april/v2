using System.Net;
using System.Text.Json;
using Forge.IntegrationTests.Api.Pipeline;

namespace Forge.IntegrationTests.Api.Modules.Billing;

/// <summary>
/// <c>/admin/reconciliation-incidents</c> served by Forge.Modules.Billing, restating privacy.ts: newest first, an
/// on-demand <c>ReconcileLedgers</c> run, resolving with a note and an audit row, owners only and branch-scoped.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReconciliationIncidentsTests(ApiDatabase database) : IAsyncLifetime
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

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpMethod method, string path, string token, string? json = null)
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
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private Task SeedIncidentAsync(string id, string branchId, string detectedAt) =>
        database.ExecuteAsync(
            """
            INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
            VALUES (@i,@b,@d::timestamptz,'invoice_over_allocated','invoice',@i,'{"allocatedMinor":2000}','open')
            """,
            ("i", id), ("b", branchId), ("d", detectedAt));

    [Fact]
    public async Task Incidents_list_newest_first_and_resolve_with_an_audit_row()
    {
        var (token, userId, branchId) = await database.CreateSessionAsync();
        await SeedIncidentAsync("ri_old_" + Guid.NewGuid().ToString("N"), branchId, "2026-12-01T10:00:00.123Z");
        var newest = "ri_new_" + Guid.NewGuid().ToString("N");
        await SeedIncidentAsync(newest, branchId, "2026-12-10T10:00:00.5Z");

        var list = await SendAsync(HttpMethod.Get, "/api/v1/admin/reconciliation-incidents", token);
        list.Status.Should().Be(HttpStatusCode.OK);
        var items = list.Body.GetProperty("items");
        items.GetArrayLength().Should().Be(2);
        var first = items[0];
        first.EnumerateObject().Select(p => p.Name).Should().Equal("id", "detectedAt", "category", "entityType", "entityId", "detailsJson", "status", "resolutionNote");
        first.GetProperty("id").GetString().Should().Be(newest);
        first.GetProperty("detectedAt").GetString().Should().Be("2026-12-10T10:00:00.500Z");
        first.GetProperty("detailsJson").GetString().Should().Be("""{"allocatedMinor": 2000}""");
        first.GetProperty("resolutionNote").ValueKind.Should().Be(JsonValueKind.Null);

        var noNote = await SendAsync(HttpMethod.Post, $"/api/v1/admin/reconciliation-incidents/{newest}/resolve", token);
        noNote.Body.GetProperty("detail").GetString().Should().Be("resolutionNote is required and must be at most 1000 characters.");
        var missing = await SendAsync(HttpMethod.Post, "/api/v1/admin/reconciliation-incidents/ri_none/resolve", token, """{"resolutionNote":"ok"}""");
        missing.Status.Should().Be(HttpStatusCode.NotFound);
        missing.Body.GetProperty("detail").GetString().Should().Be("Incident not found.");

        var resolved = await SendAsync(HttpMethod.Post, $"/api/v1/admin/reconciliation-incidents/{newest}/resolve", token, """{"resolutionNote":"Refund issued"}""");
        resolved.Status.Should().Be(HttpStatusCode.OK);
        resolved.Body.GetRawText().Should().Be($$"""{"id":"{{newest}}","status":"resolved","resolutionNote":"Refund issued"}""");
        (await database.ScalarAsync<string>("SELECT resolved_by FROM forge.reconciliation_incidents WHERE id=@i", null, ("i", newest))).Should().Be(userId);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='reconciliation.incident_resolved' AND entity_type='reconciliation_incident' AND entity_id=@i", null, ("i", newest))).Should().Be(1);
        var again = await SendAsync(HttpMethod.Post, $"/api/v1/admin/reconciliation-incidents/{newest}/resolve", token, """{"resolutionNote":"Overwrite"}""");
        again.Status.Should().Be(HttpStatusCode.Conflict);
        again.Body.GetProperty("detail").GetString().Should().Be("Incident is already resolved.");
        (await database.ScalarAsync<string>("SELECT resolution_note FROM forge.reconciliation_incidents WHERE id=@i", null, ("i", newest))).Should().Be("Refund issued");

        var other = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Get, "/api/v1/admin/reconciliation-incidents", other.Token)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        (await SendAsync(HttpMethod.Post, $"/api/v1/admin/reconciliation-incidents/{newest}/resolve", other.Token, """{"resolutionNote":"x"}""")).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Run_reconciles_now_and_is_owner_only()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var run = await SendAsync(HttpMethod.Post, "/api/v1/admin/reconciliation-incidents/run", token);
        run.Status.Should().Be(HttpStatusCode.OK);
        run.Body.GetRawText().Should().Be("""{"detectedCount":0}""");
        (await database.ScalarAsync<string>(
            "SELECT metadata->>'detectedCount' FROM forge.audit_events WHERE branch_id=@b AND action='reconciliation.run'", null, ("b", branchId))).Should().Be("0");
        await ThrottleTests.ShouldLimitAsync(async () => (await SendAsync(HttpMethod.Post, "/api/v1/admin/reconciliation-incidents/run", token)).Status);

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        (await SendAsync(HttpMethod.Post, "/api/v1/admin/reconciliation-incidents/run", manager)).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
