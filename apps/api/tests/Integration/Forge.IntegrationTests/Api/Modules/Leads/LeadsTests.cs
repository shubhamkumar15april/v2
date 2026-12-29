using System.Net;
using System.Text.Json;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Leads;

/// <summary>
/// Leads, the funnel, activities and renewal follow-ups served by Forge.Modules.Leads, restating leads.ts: phone
/// normalization, stage transitions, keyset paging, If-Match, audit rows, branch isolation, and conversion into new or confirmed existing members.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class LeadsTests(ApiDatabase database) : IAsyncLifetime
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

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private static string Today() => GymCalendar.GymDay("Asia/Kolkata", SystemClock.Instance.GetCurrentInstant());

    /// <summary>A member with one active membership ending <paramref name="endOffset"/> days from today.</summary>
    private async Task<(string MemberId, string MembershipId)> SeedMembershipAsync(string token, string branchId, string userId, string name, string phone, int endOffset)
    {
        var plan = await SendAsync(HttpMethod.Post, "/api/v1/plans", token, """{"name":"Seed","durationDays":30,"priceMinor":100000}""");
        var versionId = plan.Body.GetProperty("currentVersion").GetProperty("id").GetString()!;
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        var membershipId = "ms_" + Guid.NewGuid().ToString("N");
        var end = GymCalendar.AddDays(Today(), endOffset);
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,@first,'Member',@phone,false,'active',1,now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
            VALUES (@s,@b,@m,@v,(@end::date - 30),@end::date,'active',100000,'INR',@u,now());
            """,
            ("m", memberId), ("b", branchId), ("code", "M" + Random.Shared.Next(100000, 999999)), ("first", name), ("phone", phone),
            ("s", membershipId), ("v", versionId), ("end", end), ("u", userId));
        return (memberId, membershipId);
    }

    [Fact]
    public async Task Lead_create_normalizes_phone_and_logs_a_created_activity()
    {
        var (token, _, _) = await database.CreateSessionAsync("reception");

        var noFirst = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"lastName":"Shah","phone":"9876543210"}""");
        Detail(noFirst.Body).Should().Be("firstName is required and must be at most 100 characters.");
        var badPhone = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"firstName":"Riya","lastName":"Shah","phone":"12345"}""");
        Detail(badPhone.Body).Should().Be("Phone number is not valid.");
        var noPhone = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"firstName":"Riya","lastName":"Shah","phone":""}""");
        Detail(noPhone.Body).Should().Be("A valid phone number is required.");

        var created = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"firstName":"Riya","lastName":"Shah","phone":"98765 43210","followUpOn":"2026-12-20"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/leads/{id}");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "firstName", "lastName", "phone", "email", "source", "stage", "version");
        created.Body.GetProperty("phone").GetString().Should().Be("+919876543210");
        created.Body.GetProperty("source").GetString().Should().Be("walk_in");
        created.Body.GetProperty("stage").GetString().Should().Be("new");

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/leads/{id}", token);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        detail.Body.GetProperty("followUpOn").GetString().Should().Be("2026-12-20");
        detail.Body.GetProperty("trialAt").ValueKind.Should().Be(JsonValueKind.Null);
        var activity = detail.Body.GetProperty("activities")[0];
        activity.GetProperty("type").GetString().Should().Be("created");
        activity.GetProperty("note").GetString().Should().Be("Stage: new (walk_in)");
        detail.Body.GetProperty("matchingExistingMembers").GetArrayLength().Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action='lead.created' AND entity_id=@e", null, ("e", id))).Should().Be(1);

        var noIfMatch = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"email":"riya@example.com"}""");
        noIfMatch.Status.Should().Be((HttpStatusCode)428);
        var updated = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"email":"riya@example.com","source":"instagram","followUpOn":""}""", "\"1\"");
        updated.Status.Should().Be(HttpStatusCode.OK);
        updated.Body.GetProperty("version").GetInt32().Should().Be(2);
        updated.Body.GetProperty("phone").GetString().Should().Be("+919876543210");
        updated.Body.GetProperty("source").GetString().Should().Be("instagram");
        (await SendAsync(HttpMethod.Get, $"/api/v1/leads/{id}", token)).Body.GetProperty("followUpOn").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task Stage_transitions_follow_the_funnel()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var created = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"firstName":"Kabir","lastName":"Das","phone":"+91 98111 22333"}""");
        var id = created.Body.GetProperty("id").GetString()!;

        var badStage = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"maybe"}""", "\"1\"");
        Detail(badStage.Body).Should().Be("Invalid stage.");
        var skip = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"won"}""", "\"1\"");
        skip.Status.Should().Be(HttpStatusCode.Conflict);
        Code(skip.Body).Should().Be("invalid-stage-transition");
        Detail(skip.Body).Should().Be("Lead stage transition 'new' to 'won' is not permitted.");

        var contacted = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"contacted"}""", "\"1\"");
        contacted.Body.GetProperty("stage").GetString().Should().Be("contacted");
        contacted.Body.GetProperty("firstName").GetString().Should().Be("Kabir", "the stage move returns the whole lead");
        contacted.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"trial_booked"}""")).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"trial_booked"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        var trial = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"trial_booked","trialAt":"2026-12-20T18:00:00+05:30"}""", "\"2\"");
        trial.Status.Should().Be(HttpStatusCode.OK);
        var noReason = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"lost"}""", "\"3\"");
        Detail(noReason.Body).Should().Be("lostReason is required and must be at most 500 characters.");
        var lost = await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", token, """{"stage":"lost","lostReason":"Too far"}""", "\"3\"");
        lost.Body.GetProperty("version").GetInt32().Should().Be(4);

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/leads/{id}", token);
        detail.Body.GetProperty("lostReason").GetString().Should().Be("Too far");
        detail.Body.GetProperty("trialAt").GetString().Should().Be("2026-12-20T12:30:00.000Z", "trialAt is kept when not sent");
        detail.Body.GetProperty("activities").EnumerateArray().Select(a => a.GetProperty("note").GetString())
            .Should().Contain(["new -> contacted", "contacted -> trial_booked", "trial_booked -> lost"]);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='lead.stage_changed' AND entity_id=@e AND metadata->>'from'='trial_booked' AND metadata->>'to'='lost'",
            null, ("e", id))).Should().Be(1);

        var note = await SendAsync(HttpMethod.Post, $"/api/v1/leads/{id}/activities", token, """{"type":"call","note":"Will think about it"}""");
        note.Status.Should().Be(HttpStatusCode.Created);
        note.Response.Headers.Location!.ToString().Should().Be($"/api/v1/leads/{id}");
        note.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "type", "note", "occurredAt");
        var missingLead = await SendAsync(HttpMethod.Post, "/api/v1/leads/ld_missing/activities", token, """{}""");
        Detail(missingLead.Body).Should().Be("Lead not found.", "the lead is looked up before the fields are validated");
    }

    [Fact]
    public async Task Lead_list_pages_filters_and_counts_the_funnel()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        for (var i = 0; i < 3; i++)
        {
            await SendAsync(HttpMethod.Post, "/api/v1/leads", token, $$"""{"firstName":"Page{{i}}","lastName":"Lead","phone":"98765 1000{{i}}","source":"referral"}""");
        }

        var other = await SendAsync(HttpMethod.Post, "/api/v1/leads", token, """{"firstName":"Due","lastName":"Lead","phone":"98765 20000","followUpOn":"2020-01-01"}""");
        await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{other.Body.GetProperty("id").GetString()}", token, """{"stage":"contacted"}""", "\"1\"");

        var first = await SendAsync(HttpMethod.Get, "/api/v1/leads?source=referral&limit=2", token);
        first.Status.Should().Be(HttpStatusCode.OK);
        first.Body.GetProperty("items").EnumerateArray().Select(l => l.GetProperty("firstName").GetString()).Should().Equal("Page2", "Page1");
        first.Body.GetProperty("funnel").GetProperty("new").GetInt32().Should().Be(3);
        first.Body.GetProperty("funnel").GetProperty("contacted").GetInt32().Should().Be(1);
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;

        var second = await SendAsync(HttpMethod.Get, $"/api/v1/leads?source=referral&limit=2&cursor={Uri.EscapeDataString(cursor)}", token);
        second.Body.GetProperty("items").EnumerateArray().Select(l => l.GetProperty("firstName").GetString()).Should().Equal("Page0");
        second.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);
        var mismatched = await SendAsync(HttpMethod.Get, $"/api/v1/leads?limit=2&cursor={Uri.EscapeDataString(cursor)}", token);
        mismatched.Status.Should().Be(HttpStatusCode.BadRequest);

        var due = await SendAsync(HttpMethod.Get, "/api/v1/leads?followUpDue=TRUE", token);
        due.Body.GetProperty("items").EnumerateArray().Select(l => l.GetProperty("firstName").GetString()).Should().Equal("Due");
        var search = await SendAsync(HttpMethod.Get, "/api/v1/leads?q=page1", token);
        search.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        var unknown = await SendAsync(HttpMethod.Get, "/api/v1/leads?sort=new", token);
        Detail(unknown.Body).Should().Be("Unknown query parameter: sort");
    }

    [Fact]
    public async Task Renewals_window_and_follow_ups()
    {
        var owner = await database.SeedSessionAsync();
        var (memberId, membershipId) = await SeedMembershipAsync(owner.RawToken, owner.BranchId, owner.UserId, "Renew", "+919811100001", 3);
        await SeedMembershipAsync(owner.RawToken, owner.BranchId, owner.UserId, "Later", "+919811100002", 40);

        var window = await SendAsync(HttpMethod.Get, "/api/v1/renewals", owner.RawToken);
        window.Status.Should().Be(HttpStatusCode.OK);
        var row = window.Body.GetProperty("items").EnumerateArray().Single();
        row.EnumerateObject().Select(p => p.Name).Should()
            .Equal("membershipId", "memberId", "memberCode", "memberName", "startDate", "endDate", "status", "openFollowUp");
        row.GetProperty("memberId").GetString().Should().Be(memberId);
        row.GetProperty("endDate").GetString().Should().Be(GymCalendar.AddDays(Today(), 3));
        row.GetProperty("openFollowUp").ValueKind.Should().Be(JsonValueKind.Null);
        (await SendAsync(HttpMethod.Get, "/api/v1/renewals?window=45", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(2);
        (await SendAsync(HttpMethod.Get, "/api/v1/renewals?window=61", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(1, "out-of-range windows fall back to the branch's own, 14 days unless changed");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'policies','{"renewalWindowDays":45}'::jsonb,1,@u,now())
            ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value
            """,
            ("b", owner.BranchId), ("u", owner.UserId));
        (await SendAsync(HttpMethod.Get, "/api/v1/renewals", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(2, "the branch looks further ahead");
        await database.ExecuteAsync("DELETE FROM forge.settings WHERE branch_id=@b AND key='policies'", ("b", owner.BranchId));

        var noOutcome = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups", owner.RawToken, """{}""");
        Detail(noOutcome.Body).Should().Be("outcome is required and must be at most 64 characters.");
        var missing = await SendAsync(HttpMethod.Post, "/api/v1/memberships/ms_missing/follow-ups", owner.RawToken, """{"outcome":"contacted","followUpOn":"bad"}""");
        Detail(missing.Body).Should().Be("Membership not found.", "the membership is checked before followUpOn");

        var open = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups", owner.RawToken, """{"outcome":"contacted","note":"Call back Friday","followUpOn":"2026-12-18"}""");
        open.Status.Should().Be(HttpStatusCode.Created);
        open.Response.Headers.Location!.ToString().Should().Be("/api/v1/renewals");
        open.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "membershipId", "status", "outcome", "note");
        open.Body.GetProperty("status").GetString().Should().Be("open");
        var followUpId = open.Body.GetProperty("id").GetString()!;

        var listed = (await SendAsync(HttpMethod.Get, "/api/v1/renewals", owner.RawToken)).Body.GetProperty("items")[0].GetProperty("openFollowUp");
        listed.GetProperty("id").GetString().Should().Be(followUpId);
        listed.GetProperty("followUpOn").GetString().Should().Be("2026-12-18");

        var second = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups", owner.RawToken, """{"outcome":"will_renew"}""");
        (await database.ScalarAsync<string>("SELECT status FROM forge.renewal_follow_ups WHERE id=@id", null, ("id", followUpId))).Should().Be("closed");
        var secondId = second.Body.GetProperty("id").GetString()!;

        var closed = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups/{secondId}/close", owner.RawToken);
        closed.Status.Should().Be(HttpStatusCode.OK);
        closed.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "membershipId", "status", "closedAt");
        closed.Body.GetProperty("status").GetString().Should().Be("closed");
        var closedAt = closed.Body.GetProperty("closedAt").GetString();
        var again = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups/{secondId}/close", owner.RawToken);
        again.Body.GetProperty("closedAt").GetString().Should().Be(closedAt, "closing twice returns the stored record");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='renewal.follow_up_closed' AND entity_id=@e", null, ("e", membershipId))).Should().Be(1);

        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups", other, """{"outcome":"contacted"}""")).Status.Should().Be(HttpStatusCode.NotFound);
        var foreignClose = await SendAsync(HttpMethod.Post, $"/api/v1/memberships/{membershipId}/follow-ups/{secondId}/close", other);
        Detail(foreignClose.Body).Should().Be("Follow-up not found.");
    }

    [Fact]
    public async Task Access_matching_members_and_branch_isolation()
    {
        var owner = await database.SeedSessionAsync();
        var trainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await SeedMembershipAsync(owner.RawToken, owner.BranchId, owner.UserId, "Existing", "+919822200003", 100);

        var created = await SendAsync(HttpMethod.Post, "/api/v1/leads", owner.RawToken, """{"firstName":"Same","lastName":"Phone","phone":"9822200003"}""");
        var id = created.Body.GetProperty("id").GetString()!;
        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/leads/{id}", owner.RawToken);
        var match = detail.Body.GetProperty("matchingExistingMembers").EnumerateArray().Single();
        match.EnumerateObject().Select(p => p.Name).Should().Equal("id", "memberCode", "displayName");
        match.GetProperty("displayName").GetString().Should().Be("Existing Member");

        (await SendAsync(HttpMethod.Get, "/api/v1/leads", trainer.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Get, "/api/v1/renewals", trainer.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);

        var (other, _, _) = await database.CreateSessionAsync();
        var foreign = await SendAsync(HttpMethod.Get, $"/api/v1/leads/{id}", other);
        foreign.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(foreign.Body).Should().Be("Lead not found.");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/leads/{id}", other, """{"stage":"contacted"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Get, "/api/v1/leads", other)).Body.GetProperty("items").EnumerateArray()
            .Should().NotContain(l => l.GetProperty("id").GetString() == id);
    }

    [Fact]
    public async Task Convert_creates_or_links_members_once()
    {
        var owner = await database.SeedSessionAsync();
        var fresh = await SendAsync(HttpMethod.Post, "/api/v1/leads", owner.RawToken, """{"firstName":"New","lastName":"Joiner","phone":"9822200051","email":"nj@example.com","details":{"emergencyName":"Asha","emergencyPhone":"9822200059"}}""");
        var freshId = fresh.Body.GetProperty("id").GetString()!;
        var missingKey = await ConvertAsync(owner.RawToken, freshId, "{}", key: null);
        Detail(missingKey.Body).Should().Be("A valid Idempotency-Key header is required.");

        var key = Guid.NewGuid().ToString();
        var created = await ConvertAsync(owner.RawToken, freshId, "{}", key);
        created.Status.Should().Be(HttpStatusCode.OK);
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal("leadId", "memberId", "linkedExisting");
        created.Body.GetProperty("linkedExisting").GetBoolean().Should().BeFalse();
        var memberId = created.Body.GetProperty("memberId").GetString()!;
        (await database.ScalarAsync<string>("SELECT phone FROM forge.members WHERE id=@m", null, ("m", memberId))).Should().Be("+919822200051");
        var lead = await SendAsync(HttpMethod.Get, $"/api/v1/leads/{freshId}", owner.RawToken);
        lead.Body.GetProperty("stage").GetString().Should().Be("won");
        lead.Body.GetProperty("details").GetProperty("emergencyPhone").GetString().Should().Be("+919822200059");
        (await database.ScalarAsync<string>("SELECT details->>'emergencyPhone' FROM forge.members WHERE id=@m", null, ("m", memberId)))
            .Should().Be("+919822200059", "the enquiry's details move to the member");
        lead.Body.GetProperty("activities").EnumerateArray().Select(a => a.GetProperty("note").GetString()).Should().Contain($"Created new member {memberId}");
        (await ConvertAsync(owner.RawToken, freshId, "{}", key)).Body.GetProperty("memberId").GetString().Should().Be(memberId);
        var again = await ConvertAsync(owner.RawToken, freshId, "{}", Guid.NewGuid().ToString());
        again.Body.GetProperty("memberId").GetString().Should().Be(memberId);
        again.Body.GetProperty("linkedExisting").GetBoolean().Should().BeFalse();
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE branch_id=@b AND phone='+919822200051'", null, ("b", owner.BranchId))).Should().Be(1);

        var (existing, _) = await SeedMembershipAsync(owner.RawToken, owner.BranchId, owner.UserId, "Known", "+919822200052", 100);
        var twin = await SendAsync(HttpMethod.Post, "/api/v1/leads", owner.RawToken, """{"firstName":"Known","lastName":"Twin","phone":"9822200052"}""");
        var twinId = twin.Body.GetProperty("id").GetString()!;
        var unconfirmed = await ConvertAsync(owner.RawToken, twinId, "{}", Guid.NewGuid().ToString());
        unconfirmed.Status.Should().Be(HttpStatusCode.Conflict);
        Code(unconfirmed.Body).Should().Be("existing-member-phone-match");
        Detail(unconfirmed.Body).Should().StartWith("Phone matches existing member M");
        var linked = await ConvertAsync(owner.RawToken, twinId, $$"""{"confirmExistingMemberId":"{{existing}}"}""", Guid.NewGuid().ToString());
        linked.Body.GetProperty("memberId").GetString().Should().Be(existing);
        linked.Body.GetProperty("linkedExisting").GetBoolean().Should().BeTrue();
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='lead.converted' AND entity_id=@e", null, ("e", twinId))).Should().Be(1);

        var stranger = await SendAsync(HttpMethod.Post, "/api/v1/leads", owner.RawToken, """{"firstName":"No","lastName":"Match","phone":"9822200053"}""");
        var wrong = await ConvertAsync(
            owner.RawToken, stranger.Body.GetProperty("id").GetString()!, $$"""{"confirmExistingMemberId":"{{existing}}"}""", Guid.NewGuid().ToString());
        Detail(wrong.Body).Should().Be("The confirmed member does not match this lead.");
    }

    private async Task<(HttpStatusCode Status, JsonElement Body)> ConvertAsync(string token, string leadId, string json, string? key)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/leads/{leadId}/convert");
        request.WithSessionAndCsrf(token).Json(json);
        if (key is not null)
        {
            request.Headers.Add("Idempotency-Key", key);
        }

        var response = await _client.SendAsync(request);
        return (response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }
}
