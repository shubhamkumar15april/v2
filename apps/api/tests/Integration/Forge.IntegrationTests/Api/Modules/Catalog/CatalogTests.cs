using System.Net;
using System.Text.Json;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Catalog;

/// <summary>
/// Trainers and plans served by Forge.Modules.Catalog, restating catalog.ts: access groups, validation messages and
/// order, ETag/If-Match, plan price versions, availability windows, audit rows and branch isolation.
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
    public async Task Trainer_create_get_and_update_follow_catalog_ts()
    {
        var (token, _, _) = await database.CreateSessionAsync("manager");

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
        created.Body.GetProperty("status").GetString().Should().Be("active", "status is only read on update");
        (await AuditCountAsync("trainer.created", id)).Should().Be(1);

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{id}", token);
        detail.Status.Should().Be(HttpStatusCode.OK);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        detail.Body.GetProperty("availability").GetArrayLength().Should().Be(0);

        var noIfMatch = await SendAsync(HttpMethod.Patch, $"/api/v1/trainers/{id}", token, """{"status":"inactive"}""");
        noIfMatch.Status.Should().Be((HttpStatusCode)428);

        var badStatus = await SendAsync(HttpMethod.Patch, $"/api/v1/trainers/{id}", token, """{"status":"retired"}""", "\"1\"");
        badStatus.Status.Should().Be(HttpStatusCode.UnprocessableEntity);

        var updated = await SendAsync(HttpMethod.Patch, $"/api/v1/trainers/{id}", token, """{"status":"inactive","specialty":null}""", "\"1\"");
        updated.Status.Should().Be(HttpStatusCode.OK);
        updated.Body.GetProperty("version").GetInt32().Should().Be(2);
        updated.Body.GetProperty("status").GetString().Should().Be("inactive");
        updated.Body.GetProperty("specialty").GetString().Should().Be("Yoga");
        updated.Body.GetProperty("email").GetString().Should().Be("asha@example.com");
        updated.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        (await AuditCountAsync("trainer.updated", id)).Should().Be(1);

        var stale = await SendAsync(HttpMethod.Patch, $"/api/v1/trainers/{id}", token, """{"name":"X"}""", "\"1\"");
        stale.Status.Should().Be(HttpStatusCode.PreconditionFailed);
    }

    [Fact]
    public async Task Availability_windows_are_validated_normalised_and_removable()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var trainer = await SendAsync(HttpMethod.Post, "/api/v1/trainers", token, """{"name":"Vikram"}""");
        var id = trainer.Body.GetProperty("id").GetString()!;

        var badInstant = await SendAsync(HttpMethod.Post, $"/api/v1/trainers/{id}/availability", token, """{"startsAt":"2026-03-01 09:00","endsAt":"2026-03-01T10:00:00Z"}""");
        Detail(badInstant.Body).Should().Be("Invalid startsAt.");

        var backwards = await SendAsync(HttpMethod.Post, $"/api/v1/trainers/{id}/availability", token, """{"startsAt":"2026-03-01T10:00:00Z","endsAt":"2026-03-01T10:00:00Z"}""");
        Detail(backwards.Body).Should().Be("Availability must end after it starts.");

        var unknown = await SendAsync(HttpMethod.Post, "/api/v1/trainers/tr_missing/availability", token, """{"startsAt":"2026-03-01T09:00:00Z","endsAt":"2026-03-01T10:00:00Z"}""");
        unknown.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(unknown.Body).Should().Be("Trainer not found.");

        var later = await SendAsync(HttpMethod.Post, $"/api/v1/trainers/{id}/availability", token, """{"startsAt":"2026-03-02T14:30:00+05:30","endsAt":"2026-03-02T16:00:00+05:30"}""");
        later.Status.Should().Be(HttpStatusCode.Created);
        later.Response.Headers.Location!.ToString().Should().Be($"/api/v1/trainers/{id}/availability");
        later.Body.GetProperty("startsAt").GetString().Should().Be("2026-03-02T09:00:00.000Z");
        later.Body.GetProperty("endsAt").GetString().Should().Be("2026-03-02T10:30:00.000Z");
        var earlier = await SendAsync(HttpMethod.Post, $"/api/v1/trainers/{id}/availability", token, """{"startsAt":"2026-03-01T09:00:00Z","endsAt":"2026-03-01T10:00:00Z"}""");

        var list = await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{id}/availability", token);
        list.Body.GetProperty("items").EnumerateArray().Select(w => w.GetProperty("startsAt").GetString())
            .Should().Equal("2026-03-01T09:00:00.000Z", "2026-03-02T09:00:00.000Z");

        var windowId = earlier.Body.GetProperty("id").GetString()!;
        var removed = await SendAsync(HttpMethod.Delete, $"/api/v1/trainers/{id}/availability/{windowId}", token);
        removed.Status.Should().Be(HttpStatusCode.NoContent);
        var again = await SendAsync(HttpMethod.Delete, $"/api/v1/trainers/{id}/availability/{windowId}", token);
        again.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(again.Body).Should().Be("Availability window not found.");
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
        // Other tests also create plans named Monthly, so count only this session's branch.
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.plans WHERE branch_id=@b AND name='Monthly'", null, ("b", branchId)))
            .Should().Be(0, "a failed version rolls the plan back");

        var created = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Monthly","description":"30 days","durationDays":30,"priceMinor":150000,"freezeAllowed":true,"maxFreezeDays":7}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/plans/{id}");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "name", "active", "version", "currentVersion");
        var current = created.Body.GetProperty("currentVersion");
        current.GetProperty("versionNo").GetInt32().Should().Be(1);
        current.GetProperty("currency").GetString().Should().Be("INR");
        current.GetProperty("priceMinor").GetInt64().Should().Be(150000);
        (await AuditCountAsync("plan.created", id)).Should().Be(1);

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/plans/{id}", token);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        var version = detail.Body.GetProperty("versions")[0];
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
        second.Response.Headers.Location!.ToString().Should().Be($"/api/v1/plans/{id}");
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

        var archived = await SendAsync(HttpMethod.Post, $"/api/v1/plans/{id}/archive", token);
        archived.Status.Should().Be(HttpStatusCode.OK);
        archived.Body.GetRawText().Should().Be($$"""{"id":"{{id}}","active":false}""");
        (await AuditCountAsync("plan.archived", id)).Should().Be(1);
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
        (await SendAsync(HttpMethod.Get, $"/api/v1/plans/{planId}", other)).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Post, $"/api/v1/plans/{planId}/archive", other)).Status.Should().Be(HttpStatusCode.NotFound);
        var foreignTrainer = await SendAsync(HttpMethod.Get, $"/api/v1/trainers/{trainerId}", other);
        foreignTrainer.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(foreignTrainer.Body).Should().Be("Trainer not found.");
        (await SendAsync(HttpMethod.Get, "/api/v1/trainers", other)).Body.GetProperty("items").EnumerateArray()
            .Should().NotContain(t => t.GetProperty("id").GetString() == trainerId);
    }
}
