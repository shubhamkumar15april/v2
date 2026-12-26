using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Memberships;

/// <summary>memberships.ts served by Forge.Modules.Memberships: idempotent enroll and renew, freeze, resume and cancel.</summary>
[Collection(ApiCollection.Name)]
public sealed class MembershipsTests(ApiDatabase database) : IAsyncLifetime
{
    private static string Phone() => "+9198" + Random.Shared.Next(10_000_000, 99_999_999).ToString(System.Globalization.CultureInfo.InvariantCulture);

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

    private Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> PatchAsync(string path, string token, string json) =>
        PostAsync(path, token, json, method: HttpMethod.Patch);

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> PostAsync(
        string path, string token, string json, string? idempotencyKey = null, HttpMethod? method = null)
    {
        using var request = new HttpRequestMessage(method ?? HttpMethod.Post, path);
        request.WithSessionAndCsrf(token).Json(json);
        if (idempotencyKey is not null)
        {
            request.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone(), response);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private async Task<string> SeedPlanAsync(string branchId, bool active = true, bool freezeAllowed = true)
    {
        var plan = "pln_" + Guid.NewGuid().ToString("N");
        var version = "plv_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Monthly','',@a,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@v,@p,2,30,150000,'INR',@f,20,'2020-01-01',now());
            """,
            ("p", plan), ("b", branchId), ("v", version), ("a", active), ("f", freezeAllowed));
        return version;
    }

    private async Task<string> TodayAsync(string branchId) =>
        (await database.ScalarAsync<string>(
            "SELECT (now() AT TIME ZONE time_zone)::date::text FROM forge.branches WHERE id=@b", null, ("b", branchId)))!;

    [Fact]
    public async Task Enroll_creates_member_membership_and_invoice_once_per_key()
    {
        var (desk, _, branchId) = await database.CreateSessionAsync("reception");
        var version = await SeedPlanAsync(branchId);
        var today = await TodayAsync(branchId);
        var body = $$$"""{"planVersionId":"{{{version}}}","startDate":"{{{today}}}","member":{"firstName":"New","lastName":"Joiner","phone":"{{{Phone()}}}","email":"t@example.com"}}""";

        var missingKey = await PostAsync("/api/v1/enrollments", desk, body);
        missingKey.Status.Should().Be(HttpStatusCode.BadRequest);
        Detail(missingKey.Body).Should().Be("A valid Idempotency-Key header is required.");
        Detail((await PostAsync("/api/v1/enrollments", desk, $$"""{"planVersionId":"{{version}}","startDate":"{{today}}"}""", "k0")).Body)
            .Should().Be("Select an existing member or enter the new member's details.");

        var key = Guid.NewGuid().ToString("N");
        var first = await PostAsync("/api/v1/enrollments", desk, body, key);
        first.Status.Should().Be(HttpStatusCode.Created);
        var memberId = first.Body.GetProperty("member").GetProperty("id").GetString()!;
        first.Response.Headers.Location!.ToString().Should().Be($"/api/v1/members/{memberId}");
        first.Body.GetProperty("member").GetProperty("memberCode").GetString().Should().MatchRegex("^M-[0-9]{6,}$");
        first.Body.GetProperty("membership").GetProperty("status").GetString().Should().Be("active");
        first.Body.GetProperty("membership").GetProperty("startDate").GetString().Should().Be(today);
        var invoice = first.Body.GetProperty("invoice");
        invoice.GetProperty("totalMinor").GetInt64().Should().Be(150000);
        invoice.GetProperty("status").GetString().Should().Be("open");
        invoice.GetProperty("number").GetString().Should().StartWith("INV-");
        (await database.ScalarAsync<string>(
            "SELECT description FROM forge.invoice_lines WHERE invoice_id=@i", null, ("i", invoice.GetProperty("id").GetString())))
            .Should().Be("Monthly (v2)");
        (await database.ScalarAsync<string>(
            "SELECT type FROM forge.membership_events WHERE membership_id=@m", null, ("m", first.Body.GetProperty("membership").GetProperty("id").GetString())))
            .Should().Be("created");

        var replay = await PostAsync("/api/v1/enrollments", desk, body, key);
        replay.Status.Should().Be(HttpStatusCode.Created);
        replay.Body.GetProperty("membership").GetProperty("id").GetString().Should().Be(first.Body.GetProperty("membership").GetProperty("id").GetString());
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE branch_id=@b", null, ("b", branchId))).Should().Be(1);

        var overlap = await PostAsync(
            "/api/v1/enrollments", desk, $$"""{"memberId":"{{memberId}}","planVersionId":"{{version}}","startDate":"{{today}}"}""", Guid.NewGuid().ToString("N"));
        Code(overlap.Body).Should().Be("membership-overlap");

        var archived = await SeedPlanAsync(branchId, active: false);
        Detail((await PostAsync(
                "/api/v1/enrollments", desk, $$$"""{"planVersionId":"{{{archived}}}","startDate":"{{{today}}}","member":{"firstName":"A","lastName":"B","phone":"{{{Phone()}}}","email":"t@example.com"}}""",
                Guid.NewGuid().ToString("N"))).Body)
            .Should().Be("Archived plans cannot be selected.");
    }

    [Fact]
    public async Task Enroll_discount_is_management_only_capped_and_charged()
    {
        var (owner, _, branchId) = await database.CreateSessionAsync("owner");
        var (desk, _, _) = await database.CreateSessionAsync("reception");
        var version = await SeedPlanAsync(branchId);
        var today = await TodayAsync(branchId);
        string Body(long discount) =>
            $$$"""{"planVersionId":"{{{version}}}","startDate":"{{{today}}}","member":{"firstName":"Disc","lastName":"Ount","phone":"{{{Phone()}}}","email":"t@example.com"},"discountMinor":{{{discount}}},"discountReason":"Corporate"}""";

        var reception = await PostAsync("/api/v1/enrollments", desk, Body(1000), Guid.NewGuid().ToString("N"));
        reception.Status.Should().Be(HttpStatusCode.Forbidden);
        Detail(reception.Body).Should().Be("Only management can apply a discount.");
        Detail((await PostAsync("/api/v1/enrollments", owner, Body(150001), Guid.NewGuid().ToString("N"))).Body)
            .Should().Be("discountMinor cannot exceed the plan price.");

        var created = await PostAsync("/api/v1/enrollments", owner, Body(50000), Guid.NewGuid().ToString("N"));
        created.Status.Should().Be(HttpStatusCode.Created);
        created.Body.GetProperty("invoice").GetProperty("totalMinor").GetInt64().Should().Be(100000);
        var membershipId = created.Body.GetProperty("membership").GetProperty("id").GetString();
        (await database.ScalarAsync<long>("SELECT price_minor FROM forge.memberships WHERE id=@m", null, ("m", membershipId))).Should().Be(100000);
        (await database.ScalarAsync<string>(
                "SELECT payload->>'discountReason' FROM forge.membership_events WHERE membership_id=@m AND type='created'", null, ("m", membershipId)))
            .Should().Be("Corporate");

        // The invoice shows the discount from the membership event (the line already carries the charged price).
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/invoices/{created.Body.GetProperty("invoice").GetProperty("id").GetString()}");
        request.WithSession(owner);
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var invoice = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        var discount = invoice.GetProperty("discount");
        discount.GetProperty("listPriceMinor").GetInt64().Should().Be(150000);
        discount.GetProperty("discountMinor").GetInt64().Should().Be(50000);
        discount.GetProperty("reason").GetString().Should().Be("Corporate");
        invoice.GetProperty("totalMinor").GetInt64().Should().Be(100000);
    }

    [Fact]
    public async Task Renew_starts_after_the_current_membership_and_replays_the_existing_renewal()
    {
        var (desk, _, branchId) = await database.CreateSessionAsync("reception");
        var version = await SeedPlanAsync(branchId);
        var today = await TodayAsync(branchId);
        var enrolled = (await PostAsync(
            "/api/v1/enrollments", desk, $$$"""{"planVersionId":"{{{version}}}","startDate":"{{{today}}}","member":{"firstName":"Re","lastName":"New","phone":"{{{Phone()}}}","email":"t@example.com"}}""",
            Guid.NewGuid().ToString("N"))).Body;
        var membership = enrolled.GetProperty("membership");
        var id = membership.GetProperty("id").GetString()!;
        var endDate = DateOnly.Parse(membership.GetProperty("endDate").GetString()!, System.Globalization.CultureInfo.InvariantCulture);

        var early = await PostAsync($"/api/v1/memberships/{id}/renew", desk, $$"""{"planVersionId":"{{version}}","startDate":"{{today}}"}""", Guid.NewGuid().ToString("N"));
        Detail(early.Body).Should().Be($"Renewal startDate cannot precede {endDate.AddDays(1):yyyy-MM-dd}.");

        var renewed = await PostAsync($"/api/v1/memberships/{id}/renew", desk, $$"""{"planVersionId":"{{version}}"}""", Guid.NewGuid().ToString("N"));
        renewed.Status.Should().Be(HttpStatusCode.Created);
        renewed.Body.GetProperty("membership").GetProperty("startDate").GetString().Should().Be(endDate.AddDays(1).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
        renewed.Body.GetProperty("membership").GetProperty("status").GetString().Should().Be("scheduled");

        var again = await PostAsync($"/api/v1/memberships/{id}/renew", desk, $$"""{"planVersionId":"{{version}}"}""", Guid.NewGuid().ToString("N"));
        again.Status.Should().Be(HttpStatusCode.Created);
        again.Body.GetProperty("membership").GetProperty("id").GetString().Should().Be(renewed.Body.GetProperty("membership").GetProperty("id").GetString());
        again.Body.GetProperty("invoice").GetProperty("totalMinor").GetInt64().Should().Be(150000);

        var missing = await PostAsync("/api/v1/memberships/ms_missing/renew", desk, $$"""{"planVersionId":"{{version}}"}""", Guid.NewGuid().ToString("N"));
        missing.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(missing.Body).Should().Be("Membership not found.");
    }

    [Fact]
    public async Task Freeze_resume_and_cancel_follow_the_policy_rules()
    {
        var (owner, _, branchId) = await database.CreateSessionAsync();
        var version = await SeedPlanAsync(branchId);
        var today = await TodayAsync(branchId);
        var todayDate = DateOnly.Parse(today, System.Globalization.CultureInfo.InvariantCulture);
        string Day(int offset) => todayDate.AddDays(offset).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var id = (await PostAsync(
                "/api/v1/enrollments", owner, $$$"""{"planVersionId":"{{{version}}}","startDate":"{{{today}}}","member":{"firstName":"Fr","lastName":"Eeze","phone":"{{{Phone()}}}","email":"t@example.com"}}""",
                Guid.NewGuid().ToString("N"))).Body
            .GetProperty("membership").GetProperty("id").GetString()!;

        foreach (var unclear in new[] { "{}", """{"freeze":null,"autoRenew":true}""" })
        {
            Detail((await PatchAsync($"/api/v1/memberships/{id}", owner, unclear)).Body).Should().Be("Send either freeze or autoRenew.");
        }

        var tooLong = await PatchAsync($"/api/v1/memberships/{id}", owner, $$"""{"freeze":{"startDate":"{{today}}","plannedResumeDate":"{{Day(25)}}","reason":"trip"} }""");
        Code(tooLong.Body).Should().Be("freeze-limit-exceeded");
        Detail(tooLong.Body).Should().Be("Maximum freeze length is 20 days.");
        Detail((await PatchAsync($"/api/v1/memberships/{id}", owner, $$"""{"freeze":{"startDate":"{{Day(-1)}}","plannedResumeDate":"{{Day(5)}}","reason":"trip"} }""")).Body)
            .Should().Be("Invalid freeze date range.");

        var scheduled = await PatchAsync($"/api/v1/memberships/{id}", owner, $$"""{"freeze":{"startDate":"{{Day(3)}}","plannedResumeDate":"{{Day(10)}}","reason":"trip"} }""");
        scheduled.Status.Should().Be(HttpStatusCode.OK);
        scheduled.Body.GetProperty("status").GetString().Should().Be("active", "a future freeze leaves the membership running");
        var planned = scheduled.Body.GetProperty("freeze");
        planned.GetProperty("status").GetString().Should().Be("scheduled");
        planned.GetProperty("remainingDays").GetInt32().Should().Be(0);
        planned.GetProperty("resumedOn").ValueKind.Should().Be(JsonValueKind.Null);
        var freezeId = planned.GetProperty("id").GetString()!;
        Code((await PatchAsync($"/api/v1/memberships/{id}", owner, $$"""{"freeze":{"startDate":"{{Day(4)}}","plannedResumeDate":"{{Day(8)}}","reason":"x"} }""")).Body)
            .Should().Be("freeze-conflict");
        await database.ExecuteAsync("UPDATE forge.freezes SET status='cancelled' WHERE id=@f", ("f", freezeId));

        var frozen = await PatchAsync($"/api/v1/memberships/{id}", owner, $$"""{"freeze":{"startDate":"{{today}}","plannedResumeDate":"{{Day(5)}}","reason":"injury"} }""");
        frozen.Body.GetProperty("status").GetString().Should().Be("frozen");
        frozen.Body.GetProperty("freeze").GetProperty("status").GetString().Should().Be("active");
        frozen.Body.GetProperty("freeze").GetProperty("remainingDays").GetInt32().Should().Be(30);
        (await database.ScalarAsync<string>("SELECT status FROM forge.memberships WHERE id=@m", null, ("m", id))).Should().Be("frozen");

        var resumed = await PatchAsync($"/api/v1/memberships/{id}", owner, """{"freeze":null}""");
        resumed.Status.Should().Be(HttpStatusCode.OK);
        resumed.Body.GetProperty("status").GetString().Should().Be("active");
        resumed.Body.GetProperty("endDate").GetString().Should().Be(Day(29));
        resumed.Body.GetProperty("freeze").GetProperty("plannedResumeDate").GetString().Should().Be(Day(5));
        resumed.Body.GetProperty("freeze").GetProperty("newEndDate").GetString().Should().Be(Day(29));
        resumed.Body.GetProperty("freeze").GetProperty("resumedOn").GetString().Should().Be(today);
        (await database.ScalarAsync<string>(
            "SELECT payload->>'newEndDate' FROM forge.membership_events WHERE membership_id=@m AND type='resumed'", null, ("m", id)))
            .Should().Be(Day(29));
        Detail((await PatchAsync($"/api/v1/memberships/{id}", owner, """{"freeze":null}""")).Body).Should().Be("Membership does not have an active freeze to resume.");

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await PostAsync($"/api/v1/memberships/{id}/cancel", desk, "{}")).Status.Should().Be(HttpStatusCode.Forbidden);
        Detail((await PostAsync($"/api/v1/memberships/{id}/cancel", owner, """{"reason":"  "}""")).Body)
            .Should().Be("reason is required and must be at most 300 characters.");
        Detail((await PostAsync($"/api/v1/memberships/{id}/cancel", owner, $$"""{"effectiveDate":"{{Day(-400)}}","reason":"Moving"}""")).Body)
            .Should().Be("effectiveDate cannot be backdated before the membership start date.");
        var later = await PostAsync($"/api/v1/memberships/{id}/cancel", owner, $$"""{"effectiveDate":"{{Day(10)}}","reason":"Moving cities"}""");
        later.Body.GetProperty("status").GetString().Should().Be("active");
        later.Body.GetProperty("cancelEffectiveDate").GetString().Should().Be(Day(10));
        var now = await PostAsync($"/api/v1/memberships/{id}/cancel", owner, """{"reason":" Medical "}""");
        now.Body.GetProperty("status").GetString().Should().Be("cancelled");
        now.Body.GetProperty("endDate").GetString().Should().Be(today);
        now.Body.GetProperty("cancelEffectiveDate").GetString().Should().Be(Day(10));
        Detail((await PostAsync($"/api/v1/memberships/{id}/cancel", owner, """{"reason":"Again"}""")).Body).Should().Be("Membership is already terminal.");
        (await database.ScalarAsync<string>(
            "SELECT string_agg(metadata->>'reason', ',' ORDER BY occurred_at) FROM forge.audit_events WHERE entity_id=@m AND action='membership.cancel'",
            null,
            ("m", id))).Should().Be("Moving cities,Medical");
    }
}
