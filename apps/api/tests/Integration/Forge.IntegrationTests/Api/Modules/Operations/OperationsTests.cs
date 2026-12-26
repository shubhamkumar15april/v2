using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Operations;

/// <summary>
/// Expenses, inventory, assets and maintenance served by Forge.Modules.Operations, restating operations.ts:
/// validation messages, keyset paging, append-only reversals, stock rules, If-Match and branch isolation.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OperationsTests(ApiDatabase database) : IAsyncLifetime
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
        HttpMethod method, string path, string token, string? json = null, string? ifMatch = null, string? idempotencyKey = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (idempotencyKey is not null)
        {
            request.Headers.Add("Idempotency-Key", idempotencyKey);
        }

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

    private static string Problem(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    [Fact]
    public async Task Expenses_page_with_cursor_and_net_total()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        foreach (var (amount, day) in new[] { (1000, "2026-03-01"), (2500, "2026-03-02"), (700, "2026-03-03") })
        {
            var created = await SendAsync(HttpMethod.Post, "/api/v1/expenses", token, $$"""{"category":"Utilities","amountMinor":{{amount}},"expenseDate":"{{day}}","supplier":"Power Co"}""");
            created.Status.Should().Be(HttpStatusCode.Created);
            created.Body.GetProperty("currency").GetString().Should().Be("INR");
            created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/expenses/{created.Body.GetProperty("id").GetString()}");
        }

        var first = await SendAsync(HttpMethod.Get, "/api/v1/expenses?limit=2", token);
        first.Status.Should().Be(HttpStatusCode.OK);
        first.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("expenseDate").GetString()).Should().Equal("2026-03-03", "2026-03-02");
        // F-08: the net total covers the whole filter (all three expenses), not just the two on this page.
        first.Body.GetProperty("netTotalMinor").GetInt64().Should().Be(4200);
        var cursor = first.Body.GetProperty("nextCursor").GetString();
        cursor.Should().NotBeNull();

        var second = await SendAsync(HttpMethod.Get, $"/api/v1/expenses?limit=2&cursor={Uri.EscapeDataString(cursor!)}", token);
        second.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("amountMinor").GetInt64()).Should().Equal(1000);
        second.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);
        second.Body.GetProperty("netTotalMinor").GetInt64().Should().Be(4200);

        var mismatched = await SendAsync(HttpMethod.Get, $"/api/v1/expenses?limit=2&category=Rent&cursor={Uri.EscapeDataString(cursor!)}", token);
        mismatched.Status.Should().Be(HttpStatusCode.BadRequest);

        var unknown = await SendAsync(HttpMethod.Get, "/api/v1/expenses?sort=amount", token);
        unknown.Status.Should().Be(HttpStatusCode.BadRequest);
        unknown.Body.GetProperty("detail").GetString().Should().Be("Unknown query parameter: sort");

        var filtered = await SendAsync(HttpMethod.Get, "/api/v1/expenses?from=2026-03-02&to=2026-03-02&q=power", token);
        filtered.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        filtered.Body.GetProperty("netTotalMinor").GetInt64().Should().Be(2500);
    }

    [Theory]
    [InlineData("""{"amountMinor":1,"supplier":"s"}""", "category is required and must be at most 100 characters.")]
    [InlineData("""{"category":"c","amountMinor":0,"supplier":"s"}""", "amountMinor must be a whole number between 1 and 9007199254740991.")]
    [InlineData("""{"category":"c","amountMinor":5,"expenseDate":"2026-02-30","supplier":"s"}""", "Invalid expenseDate. Use YYYY-MM-DD.")]
    [InlineData("""{"category":"c","amountMinor":5}""", "supplier is required and must be at most 200 characters.")]
    public async Task Expense_validation_matches_bff(string body, string detail)
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var result = await SendAsync(HttpMethod.Post, "/api/v1/expenses", token, body);
        result.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        result.Body.GetProperty("detail").GetString().Should().Be(detail);
    }

    [Fact]
    public async Task A_retried_expense_with_the_same_idempotency_key_is_recorded_once()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var key = Guid.NewGuid().ToString();
        const string body = """{"category":"Retry","amountMinor":4321,"expenseDate":"2026-04-01","supplier":"Once Co"}""";
        var first = await SendAsync(HttpMethod.Post, "/api/v1/expenses", token, body, idempotencyKey: key);
        var second = await SendAsync(HttpMethod.Post, "/api/v1/expenses", token, body, idempotencyKey: key);
        first.Status.Should().Be(HttpStatusCode.Created);
        second.Status.Should().Be(HttpStatusCode.Created);
        first.Response.Headers.Location!.ToString().Should().Be($"/api/v1/expenses/{first.Body.GetProperty("id").GetString()}");
        second.Body.GetProperty("id").GetString().Should().Be(first.Body.GetProperty("id").GetString());
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.expenses WHERE branch_id=@b AND category='Retry'", null, ("b", branchId)))
            .Should().Be(1);
    }

    [Fact]
    public async Task A_retried_stock_movement_with_the_same_idempotency_key_is_recorded_once()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var item = await SendAsync(HttpMethod.Post, "/api/v1/inventory", token, """{"name":"Retry towels","reorderThreshold":1,"unitCostMinor":250}""");
        var id = item.Body.GetProperty("id").GetString();
        var key = Guid.NewGuid().ToString();
        const string body = """{"delta":4,"reason":"purchase"}""";
        var first = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, body, idempotencyKey: key);
        var second = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, body, idempotencyKey: key);
        first.Status.Should().Be(HttpStatusCode.Created);
        second.Status.Should().Be(HttpStatusCode.Created);
        first.Response.Headers.Location!.ToString().Should().Be("/api/v1/inventory");
        second.Body.GetProperty("movementId").GetString().Should().Be(first.Body.GetProperty("movementId").GetString());
        second.Body.GetProperty("onHand").GetInt64().Should().Be(4);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.inventory_movements WHERE branch_id=@b AND item_id=@i", null, ("b", branchId), ("i", id!)))
            .Should().Be(1);
    }

    [Fact]
    public async Task Expense_void_appends_one_reversal_and_is_audited()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var created = await SendAsync(HttpMethod.Post, "/api/v1/expenses", token, """{"category":"Rent","amountMinor":5000,"supplier":"Landlord"}""");
        var id = created.Body.GetProperty("id").GetString();

        var reversed = await SendAsync(HttpMethod.Post, $"/api/v1/expenses/{id}/void", token, """{"reason":"Duplicate"}""");
        reversed.Status.Should().Be(HttpStatusCode.Created);
        reversed.Body.GetProperty("amountMinor").GetInt64().Should().Be(-5000);
        reversed.Body.GetProperty("reversesExpenseId").GetString().Should().Be(id);

        var again = await SendAsync(HttpMethod.Post, $"/api/v1/expenses/{id}/void", token, """{"reason":"Again"}""");
        again.Status.Should().Be(HttpStatusCode.Conflict);
        again.Body.GetProperty("detail").GetString().Should().Be("Expense is already reversed.");

        var reversal = await SendAsync(HttpMethod.Post, $"/api/v1/expenses/{reversed.Body.GetProperty("id").GetString()}/void", token, """{"reason":"x"}""");
        reversal.Body.GetProperty("detail").GetString().Should().Be("Only positive original expenses can be reversed.");

        var list = await SendAsync(HttpMethod.Get, "/api/v1/expenses", token);
        list.Body.GetProperty("netTotalMinor").GetInt64().Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action='expense.reversed' AND branch_id=@b", null, ("b", branchId)))
            .Should().Be(1);

        var (other, _, _) = await database.CreateSessionAsync();
        var foreign = await SendAsync(HttpMethod.Post, $"/api/v1/expenses/{id}/void", other, """{"reason":"x"}""");
        foreign.Status.Should().Be(HttpStatusCode.NotFound);
        foreign.Body.GetProperty("detail").GetString().Should().Be("Expense not found.");
    }

    [Fact]
    public async Task Inventory_stock_follows_movements_and_never_goes_negative()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var item = await SendAsync(HttpMethod.Post, "/api/v1/inventory", token, """{"name":"Towels","reorderThreshold":3,"unitCostMinor":250}""");
        item.Status.Should().Be(HttpStatusCode.Created);
        item.Body.GetProperty("status").GetString().Should().Be("out");
        var id = item.Body.GetProperty("id").GetString();

        var restock = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, """{"delta":5,"reason":"purchase"}""");
        restock.Status.Should().Be(HttpStatusCode.Created);
        restock.Body.GetProperty("onHand").GetInt64().Should().Be(5);
        restock.Body.GetProperty("status").GetString().Should().Be("ok");

        var low = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, """{"delta":-2}""");
        low.Body.GetProperty("status").GetString().Should().Be("low");

        var negative = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, """{"delta":-4}""");
        negative.Status.Should().Be(HttpStatusCode.Conflict);
        Problem(negative.Body).Should().Be("negative-stock");

        var zero = await SendAsync(HttpMethod.Post, $"/api/v1/inventory/{id}/movements", token, """{"delta":0}""");
        zero.Body.GetProperty("detail").GetString().Should().Be("Inventory movement delta must be nonzero.");

        var list = await SendAsync(HttpMethod.Get, "/api/v1/inventory?q=towel", token);
        var row = list.Body.GetProperty("items").EnumerateArray().Single();
        row.GetProperty("onHand").GetInt64().Should().Be(3);
        row.GetProperty("category").GetString().Should().Be("General");
        row.GetProperty("unit").GetString().Should().Be("pcs");
        row.GetProperty("status").GetString().Should().Be("low");
    }

    [Fact]
    public async Task Assets_are_versioned_with_etags()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var created = await SendAsync(HttpMethod.Post, "/api/v1/assets", token, """{"assetTag":"TM-01","name":"Treadmill","purchaseDate":"2025-01-15"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "assetTag", "name", "location", "status", "version");
        var id = created.Body.GetProperty("id").GetString();

        var badStatus = await SendAsync(HttpMethod.Patch, $"/api/v1/assets/{id}", token, """{"status":"broken"}""", "1");
        badStatus.Body.GetProperty("detail").GetString().Should().Be("Invalid status.");

        var updated = await SendAsync(HttpMethod.Patch, $"/api/v1/assets/{id}", token, """{"status":"out_of_service","location":"Floor 2"}""", "\"1\"");
        updated.Status.Should().Be(HttpStatusCode.OK);
        updated.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        updated.Body.GetProperty("name").GetString().Should().Be("Treadmill");

        var list = await SendAsync(HttpMethod.Get, "/api/v1/assets", token);
        var asset = list.Body.GetProperty("items").EnumerateArray().Single();
        asset.GetProperty("status").GetString().Should().Be("out_of_service");
        asset.GetProperty("location").GetString().Should().Be("Floor 2");
        asset.GetProperty("serialNumber").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task Maintenance_assignment_and_trainer_rules()
    {
        var owner = await database.SeedSessionAsync();
        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var otherTrainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        var asset = await SendAsync(HttpMethod.Post, "/api/v1/assets", owner.RawToken, """{"assetTag":"BK-01","name":"Bike"}""");
        var assetId = asset.Body.GetProperty("id").GetString();

        var badAssignee = await SendAsync(HttpMethod.Post, "/api/v1/maintenance", owner.RawToken, $$"""{"assetId":"{{assetId}}","description":"Belt","dueOn":"2000-01-01","assigneeUserId":"usr_nobody"}""");
        badAssignee.Body.GetProperty("detail").GetString().Should().Be("Assignee must be an active staff user in this branch.");

        var missingAsset = await SendAsync(HttpMethod.Post, "/api/v1/maintenance", owner.RawToken, """{"assetId":"ast_missing","description":"Belt","dueOn":"2000-01-01"}""");
        missingAsset.Status.Should().Be(HttpStatusCode.NotFound);

        var task = await SendAsync(HttpMethod.Post, "/api/v1/maintenance", owner.RawToken, $$"""{"assetId":"{{assetId}}","description":"Belt","dueOn":"2000-01-01","assigneeUserId":"{{trainer.UserId}}"}""");
        task.Status.Should().Be(HttpStatusCode.Created);
        var taskId = task.Body.GetProperty("id").GetString();

        var list = await SendAsync(HttpMethod.Get, "/api/v1/maintenance", trainer.RawToken);
        list.Body.GetProperty("items").EnumerateArray().Single().GetProperty("overdue").GetBoolean().Should().BeTrue();

        var forbidden = await SendAsync(HttpMethod.Patch, $"/api/v1/maintenance/{taskId}", otherTrainer.RawToken, """{"status":"done"}""", "1");
        forbidden.Status.Should().Be(HttpStatusCode.Forbidden);
        forbidden.Body.GetProperty("detail").GetString().Should().Be("Only management or the assigned trainer may update maintenance tasks.");

        var done = await SendAsync(HttpMethod.Patch, $"/api/v1/maintenance/{taskId}", trainer.RawToken, $$"""{"status":"done","assigneeUserId":"{{otherTrainer.UserId}}"}""", "1");
        done.Status.Should().Be(HttpStatusCode.OK);
        done.Body.GetProperty("assigneeUserId").GetString().Should().Be(trainer.UserId, "trainers cannot reassign");
        done.Body.GetProperty("version").GetInt32().Should().Be(2);
        (await database.ScalarAsync<bool>("SELECT completed_at IS NOT NULL FROM forge.maintenance_tasks WHERE id=@id", null, ("id", taskId))).Should().BeTrue();

        var reassigned = await SendAsync(HttpMethod.Patch, $"/api/v1/maintenance/{taskId}", owner.RawToken, $$"""{"assigneeUserId":"{{otherTrainer.UserId}}"}""", "2");
        reassigned.Body.GetProperty("assigneeUserId").GetString().Should().Be(otherTrainer.UserId);
        (await SendAsync(HttpMethod.Get, "/api/v1/maintenance", owner.RawToken)).Body.GetProperty("items").EnumerateArray().Single()
            .GetProperty("overdue").GetBoolean().Should().BeFalse("done tasks are never overdue");
    }

    [Fact]
    public async Task Maintenance_lists_unfinished_tasks_first_and_pages_to_the_end()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var asset = await SendAsync(HttpMethod.Post, "/api/v1/assets", token, """{"assetTag":"PG-01","name":"Rower"}""");
        var assetId = asset.Body.GetProperty("id").GetString();
        async Task<string> AddAsync(string dueOn, bool done)
        {
            var task = await SendAsync(HttpMethod.Post, "/api/v1/maintenance", token, $$"""{"assetId":"{{assetId}}","description":"Service","dueOn":"{{dueOn}}"}""");
            var id = task.Body.GetProperty("id").GetString()!;
            if (done)
            {
                (await SendAsync(HttpMethod.Patch, $"/api/v1/maintenance/{id}", token, """{"status":"done"}""", "1")).Status.Should().Be(HttpStatusCode.OK);
            }

            return id;
        }

        var doneOld = await AddAsync("2019-01-01", true);
        var doneNew = await AddAsync("2020-01-01", true);
        var overdue = await AddAsync("2021-01-01", false);
        var future = await AddAsync("2099-01-01", false);

        var seen = new List<string>();
        string? cursor = null;
        do
        {
            var page = await SendAsync(HttpMethod.Get, "/api/v1/maintenance?limit=1" + (cursor is null ? string.Empty : $"&cursor={cursor}"), token);
            page.Status.Should().Be(HttpStatusCode.OK);
            seen.AddRange(page.Body.GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetString()!));
            cursor = page.Body.GetProperty("nextCursor").GetString();
        }
        while (cursor is not null && seen.Count < 10);

        seen.Should().Equal(overdue, future, doneOld, doneNew);
    }
}
