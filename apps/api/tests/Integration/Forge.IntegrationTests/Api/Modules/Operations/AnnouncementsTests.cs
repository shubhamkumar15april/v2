using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Operations;

/// <summary>
/// Announcements served by Forge.Modules.Operations: behavior restated from operations.ts (visibility by role,
/// validation order and messages, If-Match, branch isolation, audit row in the same transaction).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AnnouncementsTests(ApiDatabase database) : IAsyncLifetime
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

    private async Task<HttpResponseMessage> CreateAsync(string token, object body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/announcements")
            .WithSessionAndCsrf(token)
            .Json(JsonSerializer.Serialize(body));
        return await _client.SendAsync(request);
    }

    private async Task<JsonElement> ListAsync(string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/announcements").WithSession(token);
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    [Fact]
    public async Task Owner_creates_an_announcement_and_it_is_audited()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        using var response = await CreateAsync(token, new { title = "  Pool closed  ", body = "Maintenance", audience = "members", publishAt = "2026-01-01T10:00:00+05:30" });

        response.StatusCode.Should().Be(HttpStatusCode.Created);
        response.Headers.Location!.ToString().Should().Be("/api/v1/announcements");
        var created = await ReadAsync(response);
        created.GetProperty("id").GetString().Should().StartWith("ann_");
        created.GetProperty("title").GetString().Should().Be("Pool closed");
        created.GetProperty("audience").GetString().Should().Be("members");
        created.GetProperty("publishAt").GetString().Should().Be("2026-01-01T04:30:00.000Z");
        created.GetProperty("version").GetInt32().Should().Be(1);

        var audits = await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='announcement.created' AND entity_id=@id AND branch_id=@b",
            null, ("id", created.GetProperty("id").GetString()), ("b", branchId));
        audits.Should().Be(1);
    }

    [Fact]
    public async Task List_returns_bff_shape_with_iso_timestamps()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var _ = await CreateAsync(token, new { title = "Hello", body = "World", audience = "all_staff", publishAt = "2026-01-01T00:00:00Z", expiresAt = "2099-01-01T00:00:00Z" });

        var page = await ListAsync(token);
        page.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);
        var item = page.GetProperty("items").EnumerateArray().Single();
        item.EnumerateObject().Select(p => p.Name).Should().Equal("id", "title", "body", "audience", "publishAt", "expiresAt", "version");
        item.GetProperty("publishAt").GetString().Should().Be("2026-01-01T00:00:00.000Z");
        item.GetProperty("expiresAt").GetString().Should().Be("2099-01-01T00:00:00.000Z");
    }

    [Fact]
    public async Task Visibility_follows_role_audience_and_schedule()
    {
        var owner = await database.SeedSessionAsync();
        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var desk = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });

        foreach (var (title, audience, publishAt) in new[]
        {
            ("staff", "all_staff", "2026-01-01T00:00:00Z"),
            ("trainers", "trainers", "2026-01-01T00:00:00Z"),
            ("members", "members", "2026-01-01T00:00:00Z"),
            ("future", "all_staff", "2099-01-01T00:00:00Z"),
        })
        {
            using var created = await CreateAsync(owner.RawToken, new { title, body = "b", audience, publishAt });
            created.StatusCode.Should().Be(HttpStatusCode.Created);
        }

        static string[] Titles(JsonElement page) =>
            [.. page.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("title").GetString()!).Order(StringComparer.Ordinal)];

        Titles(await ListAsync(owner.RawToken)).Should().Equal("future", "members", "staff", "trainers");
        Titles(await ListAsync(trainer.RawToken)).Should().Equal("members", "staff", "trainers");
        Titles(await ListAsync(desk.RawToken)).Should().Equal("members", "staff");
    }

    [Theory]
    [InlineData("""{"title":"","body":"b","audience":"members","publishAt":"2026-01-01T00:00:00Z"}""", "title is required and must be at most 200 characters.")]
    [InlineData("""{"title":"t","body":"b","audience":"everyone","publishAt":"2026-01-01T00:00:00Z"}""", "Invalid audience.")]
    [InlineData("""{"title":"t","body":"b","audience":"members","publishAt":"2026-01-01"}""", "Invalid publishAt.")]
    [InlineData("""{"title":"t","body":"b","audience":"members","publishAt":"2026-01-02T00:00:00Z","expiresAt":"2026-01-01T00:00:00Z"}""", "expiresAt must be after publishAt.")]
    [InlineData("""{"title":"t","audience":"members","publishAt":"2026-01-01T00:00:00Z","expiresAt":"2026-01-01T00:00:00Z"}""", "expiresAt must be after publishAt.")]
    [InlineData("""{"title":"t","audience":"members","publishAt":"2026-01-01T00:00:00Z","expiresAt":""}""", "body is required and must be at most 4000 characters.")]
    public async Task Create_validates_in_bff_order_with_bff_messages(string body, string detail)
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/announcements").WithSessionAndCsrf(token).Json(body);
        using var response = await _client.SendAsync(request);

        response.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await ReadAsync(response)).GetProperty("detail").GetString().Should().Be(detail);
    }

    [Fact]
    public async Task Trainer_cannot_create()
    {
        var (token, _, _) = await database.CreateSessionAsync(role: "trainer");
        using var response = await CreateAsync(token, new { title = "t", body = "b", audience = "members", publishAt = "2026-01-01T00:00:00Z" });
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Update_requires_matching_if_match_and_bumps_the_version()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var created = await CreateAsync(token, new { title = "Old", body = "Body", audience = "members", publishAt = "2026-01-01T00:00:00Z", expiresAt = "2099-01-01T00:00:00Z" });
        var id = (await ReadAsync(created)).GetProperty("id").GetString();

        async Task<HttpResponseMessage> PatchAsync(string? ifMatch, string body)
        {
            using var request = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/announcements/{id}").WithSessionAndCsrf(token).Json(body);
            if (ifMatch is not null)
            {
                request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
            }

            return await _client.SendAsync(request);
        }

        using (var missing = await PatchAsync(null, """{"title":"New"}"""))
        {
            missing.StatusCode.Should().Be((HttpStatusCode)428);
        }

        using (var stale = await PatchAsync("\"7\"", """{"title":"New"}"""))
        {
            stale.StatusCode.Should().Be(HttpStatusCode.PreconditionFailed);
        }

        using (var updated = await PatchAsync("W/\"1\"", """{"title":"New","expiresAt":null}"""))
        {
            updated.StatusCode.Should().Be(HttpStatusCode.OK);
            updated.Headers.ETag!.Tag.Should().Be("\"2\"");
            var json = await ReadAsync(updated);
            json.GetProperty("title").GetString().Should().Be("New");
            json.GetProperty("version").GetInt32().Should().Be(2);
        }

        using (var early = await PatchAsync("2", """{"expiresAt":"2025-12-31T00:00:00Z"}"""))
        {
            early.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
            (await ReadAsync(early)).GetProperty("detail").GetString().Should().Be("expiresAt must be after publishAt.");
        }

        using (var cleared = await PatchAsync("2", """{"expiresAt":""}"""))
        {
            cleared.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        var item = (await ListAsync(token)).GetProperty("items").EnumerateArray().Single();
        item.GetProperty("title").GetString().Should().Be("New");
        item.GetProperty("body").GetString().Should().Be("Body");
        item.GetProperty("expiresAt").ValueKind.Should().Be(JsonValueKind.Null);
        item.GetProperty("version").GetInt32().Should().Be(3);
    }

    [Fact]
    public async Task Announcement_from_another_branch_is_not_found()
    {
        var (ownerA, _, _) = await database.CreateSessionAsync();
        var (ownerB, _, _) = await database.CreateSessionAsync();
        using var created = await CreateAsync(ownerA, new { title = "A only", body = "b", audience = "members", publishAt = "2026-01-01T00:00:00Z" });
        var id = (await ReadAsync(created)).GetProperty("id").GetString();

        (await ListAsync(ownerB)).GetProperty("items").GetArrayLength().Should().Be(0);
        using var request = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/announcements/{id}").WithSessionAndCsrf(ownerB).Json("""{"title":"x"}""");
        request.Headers.TryAddWithoutValidation("If-Match", "1");
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await ReadAsync(response)).GetProperty("detail").GetString().Should().Be("Announcement not found.");
    }
}
