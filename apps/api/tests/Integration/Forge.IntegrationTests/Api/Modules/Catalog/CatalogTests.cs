using System.Net;
using System.Text.Json;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Catalog;

/// <summary>
/// Trainers and plans served by Forge.Modules.Catalog, restating catalog.ts: access groups, validation messages and
/// order, ETag/If-Match, plan price versions, audit rows and branch isolation.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class CatalogTests(ApiDatabase database) : IAsyncLifetime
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

    private Task<long> AuditCountAsync(string action, string entityId) =>
        database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action=@a AND entity_id=@e", null, ("a", action), ("e", entityId));

    [Fact]
    public async Task Trainer_create_and_get_follow_catalog_ts()
    {
        var (token, _, branchId) = await database.CreateSessionAsync("manager");

        var missingName = await SendAsync(HttpMethod.Post, "/api/v1/trainers", token, """{"specialty":"Yoga"}""");
        missingName.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(missingName.Body).Should().Be("name is required and must be at most 200 characters.");

        var longPhone = await SendAsync(HttpMethod.Post, "/api/v1/trainers", token, $$"""{"name":"Asha","phone":"{{new string('9', 41)}}"}""");
        Detail(longPhone.Body).Should().Be("phone is required and must be at most 40 characters.");

        var created = await SendAsync(HttpMethod.Post, "/api/v1/trainers", token, """{"name":"  Asha Rao ","specialty":"Yoga","phone":"","email":"asha@example.com","status":"inactive"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        id.Should().StartWith("tr_");
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/trainers/{id}");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "name", "specialty", "phone", "email", "status", "version");
        created.Body.GetProperty("name").GetString().Should().Be("Asha Rao");
        created.Body.GetProperty("phone").ValueKind.Should().Be(JsonValueKind.Null);
        created.Body.GetProperty("status").GetString().Should().Be("active", "a new trainer always starts active");
        (await AuditCountAsync("trainer.created", id)).Should().Be(1);

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{id}", token);
        detail.Status.Should().Be(HttpStatusCode.OK);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        detail.Body.GetProperty("availability").GetArrayLength().Should().Be(0);

        // Windows recorded earlier are still read, oldest first.
        await database.ExecuteAsync(
            """
            INSERT INTO forge.trainer_availability (id,branch_id,trainer_id,starts_at,ends_at,created_at) VALUES
              (@a,@b,@t,'2026-03-02T09:00:00Z','2026-03-02T10:30:00Z',now()),(@c,@b,@t,'2026-03-01T09:00:00Z','2026-03-01T10:00:00Z',now())
            """,
            ("a", "av_" + Guid.NewGuid().ToString("N")), ("c", "av_" + Guid.NewGuid().ToString("N")), ("b", branchId), ("t", id));
        (await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{id}", token)).Body.GetProperty("availability").EnumerateArray()
            .Select(w => w.GetProperty("startsAt").GetString())
            .Should().Equal("2026-03-01T09:00:00.000Z", "2026-03-02T09:00:00.000Z");
    }

    [Fact]
    public async Task Trainer_update_keeps_what_is_left_out_and_needs_the_current_version()
    {
        var (token, _, branchId) = await database.CreateSessionAsync("manager");
        var created = await SendAsync(HttpMethod.Post, "/api/v1/trainers", token, """{"name":"Asha Rao","specialty":"Yoga","phone":"98","email":"asha@example.com"}""");
        var path = $"/api/v1/trainers/{created.Body.GetProperty("id").GetString()}";

        (await SendAsync(HttpMethod.Patch, path, token, """{"name":" "}""", "\"1\"")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var saved = await SendAsync(HttpMethod.Patch, path, token, """{"name":" Asha R ","phone":"","email":null,"status":"inactive"}""", "\"1\"");
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Body.ToString());
        saved.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        saved.Body.GetProperty("name").GetString().Should().Be("Asha R");
        saved.Body.GetProperty("specialty").GetString().Should().Be("Yoga");
        saved.Body.GetProperty("phone").ValueKind.Should().Be(JsonValueKind.Null, "an empty phone clears it");
        saved.Body.GetProperty("email").GetString().Should().Be("asha@example.com", "null leaves it as it was");
        saved.Body.GetProperty("status").GetString().Should().Be("active", "the status is not editable here");
        (await AuditCountAsync("trainer.updated", saved.Body.GetProperty("id").GetString()!)).Should().Be(1);

        (await SendAsync(HttpMethod.Patch, path, token, """{"name":"Late"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = branchId, ExtraBranches = [branchId] });
        (await SendAsync(HttpMethod.Patch, path, reception.RawToken, """{"name":"X"}""", "\"2\"")).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Plan_create_defaults_currency_and_effective_day_from_the_branch()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();

        var noName = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"durationDays":30,"priceMinor":150000}""");
        Detail(noName.Body).Should().Be("name is required and must be at most 200 characters.");
        var zeroDays = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Monthly","durationDays":0,"priceMinor":150000}""");
        Detail(zeroDays.Body).Should().Be("durationDays must be a whole number between 1 and 36600.");
        var fractional = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Monthly","durationDays":30,"priceMinor":10.5}""");
        Detail(fractional.Body).Should().Be("priceMinor must be a whole number between 0 and 9007199254740991.");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.plans WHERE name='Monthly' AND branch_id=@b", null, ("b", branchId))).Should().Be(0, "a failed version rolls the plan back");

        var created = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Monthly","description":"30 days","durationDays":30,"priceMinor":150000,"freezeAllowed":true,"maxFreezeDays":7}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be("/api/v1/plans", "plans are read from the list");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "name", "active", "version", "currentVersion");
        var current = created.Body.GetProperty("currentVersion");
        current.GetProperty("versionNo").GetInt32().Should().Be(1);
        current.GetProperty("currency").GetString().Should().Be("INR");
        current.GetProperty("priceMinor").GetInt64().Should().Be(150000);
        (await AuditCountAsync("plan.created", id)).Should().Be(1);

        var plans = await SendAsync(HttpMethod.Get, "/api/v1/plans", token);
        var version = plans.Body.GetProperty("items").EnumerateArray().Single(p => p.GetProperty("id").GetString() == id).GetProperty("versions")[0];
        version.GetProperty("effectiveFrom").GetString().Should().Be(GymCalendar.GymDay("Asia/Kolkata", SystemClock.Instance.GetCurrentInstant()));
        version.GetProperty("freezeAllowed").GetBoolean().Should().BeTrue();
        version.GetProperty("maxFreezeDays").GetInt32().Should().Be(7);
        version.GetProperty("priceMinor").GetRawText().Should().Be("150000");
    }

    [Fact]
    public async Task Plan_versions_rename_archive_and_list()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var created = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Quarterly","durationDays":90,"priceMinor":400000,"effectiveFrom":"2026-01-01"}""");
        var id = created.Body.GetProperty("id").GetString()!;

        var noCurrency = await SendAsync(HttpMethod.Post, $"/api/v1/plans/{id}/versions", token, """{"durationDays":90,"priceMinor":420000,"effectiveFrom":"2026-04-01"}""");
        Detail(noCurrency.Body).Should().Be("currency is required and must be at most 3 characters.");
        var badCurrency = await SendAsync(HttpMethod.Post, $"/api/v1/plans/{id}/versions", token, """{"currency":"u1d","durationDays":90,"priceMinor":420000,"effectiveFrom":"2026-04-01"}""");
        Detail(badCurrency.Body).Should().Be("Currency must be a 3-letter ISO code.");
        var noDay = await SendAsync(HttpMethod.Post, $"/api/v1/plans/{id}/versions", token, """{"currency":"inr","durationDays":90,"priceMinor":420000}""");
        Detail(noDay.Body).Should().Be("effectiveFrom is required and must be at most 10 characters.");

        var second = await SendAsync(HttpMethod.Post, $"/api/v1/plans/{id}/versions", token, """{"currency":"inr","durationDays":90,"priceMinor":420000,"effectiveFrom":"2026-04-01"}""");
        second.Status.Should().Be(HttpStatusCode.Created);
        second.Response.Headers.Location!.ToString().Should().Be("/api/v1/plans");
        second.Body.EnumerateObject().Select(p => p.Name).Should()
            .Equal("id", "planId", "versionNo", "durationDays", "priceMinor", "currency", "freezeAllowed", "maxFreezeDays", "effectiveFrom");
        second.Body.GetProperty("versionNo").GetInt32().Should().Be(2);
        second.Body.GetProperty("currency").GetString().Should().Be("INR");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='plan.version_created' AND entity_id=@e AND metadata->>'versionNo'='2'", null, ("e", id)))
            .Should().Be(1);

        var renamed = await SendAsync(HttpMethod.Patch, $"/api/v1/plans/{id}", token, """{"name":"Quarterly Plus","description":null}""", "1");
        renamed.Status.Should().Be(HttpStatusCode.OK);
        renamed.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "name", "description", "active", "version");
        renamed.Body.GetProperty("version").GetInt32().Should().Be(2);
        renamed.Response.Headers.ETag!.Tag.Should().Be("\"2\"");

        var list = await SendAsync(HttpMethod.Get, "/api/v1/plans", token);
        var item = list.Body.GetProperty("items").EnumerateArray().Single(p => p.GetProperty("id").GetString() == id);
        item.GetProperty("versions").EnumerateArray().Select(v => v.GetProperty("versionNo").GetInt32()).Should().Equal(1, 2);
        item.GetProperty("versions")[1].GetProperty("effectiveFrom").GetString().Should().Be("2026-04-01");
        list.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);

        // Archiving is an edit of the plan, under the same If-Match rule.
        (await SendAsync(HttpMethod.Patch, $"/api/v1/plans/{id}", token, """{"active":false}""", "1")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        Detail((await SendAsync(HttpMethod.Patch, $"/api/v1/plans/{id}", token, """{"active":true}""", "2")).Body).Should().Be("active can only be set to false.");
        var archived = await SendAsync(HttpMethod.Patch, $"/api/v1/plans/{id}", token, """{"active":false}""", "2");
        archived.Status.Should().Be(HttpStatusCode.OK);
        archived.Body.GetProperty("active").GetBoolean().Should().BeFalse();
        archived.Body.GetProperty("name").GetString().Should().Be("Quarterly Plus", "archiving alone keeps the other fields");
        (await AuditCountAsync("plan.archived", id)).Should().Be(1);
        (await AuditCountAsync("plan.updated", id)).Should().Be(1);
        (await database.ScalarAsync<int>("SELECT version FROM forge.plans WHERE id=@id", null, ("id", id))).Should().Be(3);
    }

    [Fact]
    public async Task Access_groups_query_rules_and_branch_isolation()
    {
        var owner = await database.SeedSessionAsync();
        var manager = await database.SeedSessionAsync(new SessionSeed { Role = "manager", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var trainerUser = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });

        var plan = await SendAsync(HttpMethod.Post, "/api/v1/plans", owner.RawToken, """{"name":"Annual","durationDays":365,"priceMinor":1200000}""");
        var planId = plan.Body.GetProperty("id").GetString()!;
        var trainer = await SendAsync(HttpMethod.Post, "/api/v1/trainers", owner.RawToken, """{"name":"Meera"}""");
        var trainerId = trainer.Body.GetProperty("id").GetString()!;

        (await SendAsync(HttpMethod.Post, "/api/v1/plans", manager.RawToken, """{"name":"X","durationDays":1,"priceMinor":1}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, "/api/v1/plans", reception.RawToken)).Status.Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, "/api/v1/plans", trainerUser.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, "/api/v1/trainers", trainerUser.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{trainerId}", trainerUser.RawToken)).Status.Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Post, "/api/v1/trainers", reception.RawToken, """{"name":"Y"}""")).Status.Should().Be(HttpStatusCode.Forbidden);

        var unknownKey = await SendAsync(HttpMethod.Get, "/api/v1/trainers?sort=name", owner.RawToken);
        unknownKey.Status.Should().Be(HttpStatusCode.BadRequest);
        Detail(unknownKey.Body).Should().Be("Unknown query parameter: sort");
        var badLimit = await SendAsync(HttpMethod.Get, "/api/v1/plans?limit=101", owner.RawToken);
        Detail(badLimit.Body).Should().Be("limit must be between 1 and 100.");

        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Get, "/api/v1/plans", other)).Body.GetProperty("items").EnumerateArray()
            .Should().NotContain(p => p.GetProperty("id").GetString() == planId);
        (await SendAsync(HttpMethod.Patch, $"/api/v1/plans/{planId}", other, """{"active":false}""", "1")).Status.Should().Be(HttpStatusCode.NotFound);
        var foreignTrainer = await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{trainerId}", other);
        foreignTrainer.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(foreignTrainer.Body).Should().Be("Trainer not found.");
        (await SendAsync(HttpMethod.Get, "/api/v1/trainers", other)).Body.GetProperty("items").EnumerateArray()
            .Should().NotContain(t => t.GetProperty("id").GetString() == trainerId);
    }
}
