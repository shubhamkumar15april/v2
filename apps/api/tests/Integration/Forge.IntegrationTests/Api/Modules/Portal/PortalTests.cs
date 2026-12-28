using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.IntegrationTests.Api.Pipeline;

namespace Forge.IntegrationTests.Api.Modules.Portal;

/// <summary>
/// Workout plans, health consent, encrypted assessments and the member/trainer portals served by Forge.Modules.Portal,
/// restating portal.ts: the health access rule (assigned trainer or the member themself, 404 otherwise), draft and
/// published versions, consent gating, the <c>frg_hd1</c> envelope at rest, portal reads, export and deletion requests.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PortalTests(ApiDatabase database) : IAsyncLifetime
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

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response, string Text)> SendAsync(
        HttpMethod method, string path, string token, string? json = null)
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
        var body = text.Length == 0 || text[0] is not ('{' or '[') ? default : JsonDocument.Parse(text).RootElement.Clone();
        return (response.StatusCode, body, response, text);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private sealed record World(SeededSession Owner, SeededSession Coach, SeededSession Portal, string MemberId, string TrainerId);

    private async Task<World> SeedAsync()
    {
        var owner = await database.SeedSessionAsync();
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        var trainerId = "trn_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Pia','Rao','+919800000001','pia@example.com',false,'active',1,now());
            INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES (@t,@b,'Coach','Strength','active',1,now());
            INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
            VALUES (@a,@b,@m,@t,current_date,@u,now());
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "P" + Random.Shared.Next(100000, 999999)), ("t", trainerId),
            ("a", "tas_" + Guid.NewGuid().ToString("N")), ("u", owner.UserId));
        var coach = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET trainer_id=@t WHERE id=@u", ("t", trainerId), ("u", coach.UserId));
        var portal = await database.SeedSessionAsync(new SessionSeed { Role = "member", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET member_id=@m WHERE id=@u", ("m", memberId), ("u", portal.UserId));
        return new World(owner, coach, portal, memberId, trainerId);
    }

    [Fact]
    public async Task Workout_plans_are_trainer_written_and_members_see_published_versions_only()
    {
        var w = await SeedAsync();
        var path = $"/api/v1/members/{w.MemberId}/workout-plans";
        (await SendAsync(HttpMethod.Get, path, w.Owner.RawToken)).Status.Should().Be(HttpStatusCode.NotFound);
        Detail((await SendAsync(HttpMethod.Post, path, w.Portal.RawToken, """{"title":"Mine"}""")).Body).Should().Be("Workout plan not found.");
        Detail((await SendAsync(HttpMethod.Post, path, w.Coach.RawToken, """{"contentJson":"[1]","title":"x"}""")).Body)
            .Should().Be("contentJson must be a valid JSON object.");

        var created = await SendAsync(HttpMethod.Post, path, w.Coach.RawToken, """{"title":"Strength block","contentJson":"{\"days\":3}"}""");
        created.Status.Should().Be(HttpStatusCode.Created, created.Text);
        created.Response.Headers.Location!.ToString().Should().Be(path);
        var planId = created.Body.GetProperty("id").GetString()!;
        created.Body.GetProperty("versionNo").GetInt32().Should().Be(1);
        var draft = created.Body.GetProperty("draftVersionId").GetString()!;

        var second = await SendAsync(HttpMethod.Post, $"/api/v1/workout-plans/{planId}/versions", w.Coach.RawToken, """{"contentJson":"{\"days\":4}"}""");
        second.Status.Should().Be(HttpStatusCode.Created);
        second.Body.GetProperty("versionNo").GetInt32().Should().Be(2);
        second.Body.GetProperty("published").GetBoolean().Should().BeFalse();

        (await SendAsync(HttpMethod.Get, path, w.Portal.RawToken)).Body.GetProperty("items")[0].GetProperty("versions").GetArrayLength().Should().Be(0);
        var published = await SendAsync(HttpMethod.Post, $"/api/v1/workout-plans/{planId}/versions/{draft}/publish", w.Coach.RawToken);
        published.Status.Should().Be(HttpStatusCode.OK, published.Text);
        published.Body.GetProperty("publishedAt").GetString().Should().EndWith("Z");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/workout-plans/{planId}/versions/{draft}/publish", w.Coach.RawToken)).Body)
            .Should().Be("Published workout plan versions are immutable.");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/workout-plans/{planId}/versions/wpv_missing/publish", w.Coach.RawToken)).Body)
            .Should().Be("Workout version not found.");

        var mine = (await SendAsync(HttpMethod.Get, path, w.Portal.RawToken)).Body;
        mine.GetProperty("disclaimer").GetString().Should().StartWith("Workouts and body measurements are non-medical");
        var versions = mine.GetProperty("items")[0].GetProperty("versions");
        versions.GetArrayLength().Should().Be(1);
        versions[0].GetProperty("contentJson").GetString().Should().Be("""{"days": 3}""");
        versions[0].GetProperty("publishedAt").GetString().Should().EndWith("+00:00");
        (await SendAsync(HttpMethod.Get, path, w.Coach.RawToken)).Body.GetProperty("items")[0].GetProperty("versions").GetArrayLength().Should().Be(2);
    }

    [Fact]
    public async Task Assessments_need_member_consent_and_are_encrypted_at_rest()
    {
        var w = await SeedAsync();
        var assessments = $"/api/v1/members/{w.MemberId}/assessments";
        var consents = $"/api/v1/members/{w.MemberId}/consents";
        var conflict = await SendAsync(HttpMethod.Post, assessments, w.Coach.RawToken, """{"measuresJson":"{\"weightKg\":72.5}"}""");
        conflict.Status.Should().Be(HttpStatusCode.Conflict);
        conflict.Body.GetProperty("type").GetString().Should().EndWith("consent-required");

        Detail((await SendAsync(HttpMethod.Post, consents, w.Coach.RawToken, """{"evidenceNote":"x"}""")).Body)
            .Should().Be("Only the member may grant health consent.");
        (await SendAsync(HttpMethod.Post, consents, w.Owner.RawToken, """{"evidenceNote":"x"}""")).Status.Should().Be(HttpStatusCode.NotFound);
        var granted = await SendAsync(HttpMethod.Post, consents, w.Portal.RawToken, """{"evidenceNote":"Signed at desk"}""");
        granted.Status.Should().Be(HttpStatusCode.Created, granted.Text);
        granted.Body.GetProperty("purpose").GetString().Should().Be("assessments");
        var consentId = granted.Body.GetProperty("id").GetString()!;

        var recorded = await SendAsync(
            HttpMethod.Post, assessments, w.Coach.RawToken, """{"measuresJson":"{\"weightKg\":72.5}","notes":"Knee","assessedOn":"2026-12-01"}""");
        recorded.Status.Should().Be(HttpStatusCode.Created, recorded.Text);
        recorded.Body.GetProperty("assessedOn").GetString().Should().Be("2026-12-01");
        var stored = await database.ScalarAsync<string>(
            "SELECT measures::text||'|'||coalesce(notes,'∅') FROM forge.assessments WHERE id=@id", null, ("id", recorded.Body.GetProperty("id").GetString()!));
        stored.Should().StartWith("{\"frg_hd1\": \"app.").And.EndWith("|∅");

        var list = (await SendAsync(HttpMethod.Get, assessments, w.Portal.RawToken)).Body;
        list.GetProperty("hasActiveConsent").GetBoolean().Should().BeTrue();
        list.GetProperty("items")[0].GetProperty("measuresJson").GetString().Should().Be("""{"weightKg": 72.5}""");
        list.GetProperty("items")[0].GetProperty("notes").GetString().Should().Be("Knee");
        list.GetProperty("items")[0].GetProperty("consentId").GetString().Should().Be(consentId);
        const string views = "SELECT count(*) FROM forge.audit_events WHERE entity_type='health_record' AND entity_id=@m";
        (await database.ScalarAsync<long>(views, null, ("m", w.MemberId))).Should().Be(0, "a member reading their own is not logged");
        (await SendAsync(HttpMethod.Get, assessments, w.Coach.RawToken)).Status.Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<long>(views + " AND action='assessment.viewed' AND actor_role='trainer' AND metadata='{}'::jsonb", null, ("m", w.MemberId)))
            .Should().Be(1, "who looked, whose and when, never what it says");

        var withdrawn = await SendAsync(HttpMethod.Post, $"/api/v1/consents/{consentId}/withdraw", w.Portal.RawToken);
        withdrawn.Status.Should().Be(HttpStatusCode.OK, withdrawn.Text);
        withdrawn.Body.GetProperty("withdrawnAt").GetString().Should().EndWith("Z");
        var after = (await SendAsync(HttpMethod.Get, assessments, w.Coach.RawToken)).Body;
        after.GetProperty("hasActiveConsent").GetBoolean().Should().BeFalse();
        after.GetProperty("consents")[0].GetProperty("id").GetString().Should().Be(consentId);
        after.GetProperty("consents")[0].GetProperty("withdrawnAt").ValueKind.Should().Be(JsonValueKind.String);
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/consents/cns_missing/withdraw", w.Portal.RawToken)).Body).Should().Be("Consent not found.");
    }

    /// <summary>The lists come out of PostgreSQL as JSON; apps/web/tests/database/page-statements.test.ts expects the same answer.</summary>
    [Fact]
    public async Task Portal_start_page_writes_dates_times_and_amounts_as_before()
    {
        var w = await SeedAsync();
        const string today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
        await database.ExecuteAsync(
            $"""
            UPDATE forge.branches SET time_zone='Asia/Kolkata' WHERE id=@b;
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@m||'pl',@b,'Monthly','',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
            VALUES (@m||'pv',@m||'pl',1,30,100000,'INR',true,20,current_date-100,now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
            VALUES (@m||'s',@b,@m,@m||'pv',{today}-20,{today}+9,'active',100000,'INR','test',now(),true);
            INSERT INTO forge.freezes (id,branch_id,membership_id,start_date,planned_resume_date,remaining_days,status,reason,created_by,created_at)
            VALUES (@m||'f',@b,@m||'s',{today}+2,{today}+5,7,'scheduled','Trip','test',now());
            INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
            VALUES (@m||'i',@b,@m,'INV-1','partially_paid',{today},{today},5000,'INR',1,'test',now());
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
            VALUES (@m||'p',@b,@m,2000,'INR','cash',now(),'test',now());
            INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
            VALUES (@m||'a',@b,@m||'p',@m||'i',2000,'test',now());
            INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
            VALUES (@m||'v',@b,@m,now(),{today},'desk','test',now());
            INSERT INTO forge.classes (id,branch_id,name,trainer_id,starts_at,ends_at,capacity,status,version,created_by,created_at)
            VALUES (@m||'c',@b,'Yoga',@t,'2099-01-01 05:30:00.123456+00','2099-01-01 06:30:00+00',10,'scheduled',1,'test',now());
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at)
            VALUES (@m||'b',@b,@m||'c',@m,'booked',false,'test',now());
            INSERT INTO forge.announcements (id,branch_id,title,body,audience,publish_at,version,created_by,created_at)
            VALUES (@m||'n',@b,'News','Text','members',now(),1,'test',now()),(@m||'o',@b,'Staff news','Text','all_staff',now(),1,'test',now());
            """,
            ("m", w.MemberId), ("b", w.Owner.BranchId), ("t", w.TrainerId));

        string Day(int offset) => DateTime.UtcNow.AddMinutes(330).AddDays(offset).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        void Same(JsonElement actual, string expected) =>
            JsonNode.DeepEquals(JsonNode.Parse(actual.GetRawText()), JsonNode.Parse(expected)).Should().BeTrue($"{actual.GetRawText()} should be {expected}");

        var mine = (await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Portal.RawToken)).Body.GetProperty("member");
        mine.GetProperty("member").GetProperty("accessStatus").GetString().Should().Be("active");
        Same(mine.GetProperty("memberships"), $$"""
            [{"id":"{{w.MemberId}}s","status":"active","startDate":"{{Day(-20)}}","endDate":"{{Day(9)}}","planName":"Monthly","versionNo":1,
              "priceMinor":100000,"currency":"INR","cancelEffectiveDate":null,"autoRenew":true,
              "freeze":{"status":"scheduled","startDate":"{{Day(2)}}","plannedResumeDate":"{{Day(5)}}"} }]
            """);
        Same(mine.GetProperty("invoices"), $$"""
            [{"id":"{{w.MemberId}}i","number":"INV-1","status":"partially_paid","totalMinor":5000,"currency":"INR","outstandingMinor":3000}]
            """);
        Same(mine.GetProperty("recentAttendance"), $$"""[{"id":"{{w.MemberId}}v","gymDay":"{{Day(0)}}","source":"desk"}]""");
        Same(mine.GetProperty("upcomingBookings"), $$"""
            [{"id":"{{w.MemberId}}b","classId":"{{w.MemberId}}c","className":"Yoga","startsAt":"2099-01-01T05:30:00.123Z","status":"booked",
              "deliveryMode":"in_person","meetingUrl":null,"location":null}]
            """);
        Same(mine.GetProperty("announcements"), $$"""[{"id":"{{w.MemberId}}n","title":"News","body":"Text"}]""");

        var coach = (await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Coach.RawToken)).Body.GetProperty("trainer");
        coach.GetProperty("assignedMembers").GetArrayLength().Should().Be(1);
        Same(coach.GetProperty("upcomingClasses"), $$"""
            [{"id":"{{w.MemberId}}c","name":"Yoga","startsAt":"2099-01-01T05:30:00.123456+00:00","endsAt":"2099-01-01T06:30:00+00:00","capacity":10,
              "deliveryMode":"in_person","meetingUrl":null,"location":null,"status":"scheduled"}]
            """);
        Same(coach.GetProperty("announcements"), $$"""[{"id":"{{w.MemberId}}o","title":"Staff news","body":"Text","audience":"all_staff"}]""");
    }

    [Fact]
    public async Task Portal_sends_100_invoices_and_never_leaves_out_an_unpaid_one()
    {
        var w = await SeedAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
            SELECT @m||'i'||n,@b,@m,'INV-'||n,CASE WHEN n=1 THEN 'open' ELSE 'paid' END,current_date-200+n,current_date-200+n,5000,'INR',1,'test',now()
            FROM generate_series(1,120) n
            """,
            ("m", w.MemberId), ("b", w.Owner.BranchId));

        var invoices = (await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Portal.RawToken)).Body.GetProperty("member").GetProperty("invoices");
        invoices.GetArrayLength().Should().Be(100);
        invoices[0].GetProperty("number").GetString().Should().Be("INV-120");
        invoices[99].GetProperty("number").GetString().Should().Be("INV-1");
    }

    [Fact]
    public async Task Member_portal_export_deletion_request_and_trainer_portal()
    {
        var w = await SeedAsync();
        var unlinkedTrainer = await database.SeedSessionAsync(new SessionSeed { Role = "trainer" });
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/portal", unlinkedTrainer.RawToken)).Body).Should().Be("Trainer portal requires a linked Trainer account.");
        var unlinkedMember = await database.SeedSessionAsync(new SessionSeed { Role = "member" });
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/portal", unlinkedMember.RawToken)).Body).Should().Be("Member portal requires a linked Member account.");
        (await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Owner.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);

        var home = await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Portal.RawToken);
        home.Status.Should().Be(HttpStatusCode.OK, home.Text);
        home.Body.GetProperty("trainer").ValueKind.Should().Be(JsonValueKind.Null);
        var portal = home.Body.GetProperty("member");
        portal.GetProperty("member").GetProperty("id").GetString().Should().Be(w.MemberId);
        portal.GetProperty("member").GetProperty("accessStatus").GetString().Should().Be("none");
        portal.GetProperty("member").GetProperty("currency").GetString().Should().Be("INR");
        portal.GetProperty("memberships").GetArrayLength().Should().Be(0);
        var branchZone = await database.ScalarAsync<string>("SELECT time_zone FROM forge.branches WHERE id=@b", null, ("b", w.Owner.BranchId));
        portal.GetProperty("timeZone").GetString().Should().Be(branchZone);

        var csv = await SendAsync(HttpMethod.Get, "/api/v1/portal/member/export", w.Portal.RawToken);
        csv.Response.Content.Headers.ContentType!.MediaType.Should().Be("text/csv");
        csv.Text.Should().StartWith("\"member_code\",\"first_name\",\"last_name\",\"phone\",\"email\",\"status\"\r\n");
        csv.Text.Should().Contain("\"Pia\",\"Rao\",\"'+919800000001\",\"pia@example.com\",\"active\"");

        await ThrottleTests.ShouldLimitAsync(async () => (await SendAsync(HttpMethod.Get, "/api/v1/portal/member/export", w.Portal.RawToken)).Status);

        Detail((await SendAsync(HttpMethod.Post, "/api/v1/portal/member/deletion-request", w.Portal.RawToken, "{}")).Body).Should().Be("reason is required and must be at most 500 characters.");
        var requested = await SendAsync(HttpMethod.Post, "/api/v1/portal/member/deletion-request", w.Portal.RawToken, """{"reason":"Moving away"}""");
        requested.Status.Should().Be(HttpStatusCode.Created, requested.Text);
        requested.Response.Headers.Location!.ToString().Should().Be("/api/v1/portal");
        requested.Body.GetProperty("status").GetString().Should().Be("pending");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.deletion_requests WHERE member_id=@m", null, ("m", w.MemberId))).Should().Be(1);

        // F-10 (owner decision): asking again while the request is pending returns it (200) and files nothing new.
        var repeated = await SendAsync(HttpMethod.Post, "/api/v1/portal/member/deletion-request", w.Portal.RawToken, """{"reason":"Still moving"}""");
        repeated.Status.Should().Be(HttpStatusCode.OK, repeated.Text);
        repeated.Body.GetProperty("id").GetString().Should().Be(requested.Body.GetProperty("id").GetString());
        repeated.Body.GetProperty("status").GetString().Should().Be("pending");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.deletion_requests WHERE member_id=@m", null, ("m", w.MemberId))).Should().Be(1);

        var coachHome = await SendAsync(HttpMethod.Get, "/api/v1/portal", w.Coach.RawToken);
        coachHome.Status.Should().Be(HttpStatusCode.OK, coachHome.Text);
        coachHome.Body.GetProperty("member").ValueKind.Should().Be(JsonValueKind.Null);
        var trainer = coachHome.Body.GetProperty("trainer");
        trainer.GetProperty("trainerId").GetString().Should().Be(w.TrainerId);
        trainer.GetProperty("assignedMembers")[0].GetProperty("displayName").GetString().Should().Be("Pia Rao");
        trainer.GetProperty("upcomingClasses").GetArrayLength().Should().Be(0);
        trainer.GetProperty("timeZone").GetString().Should().Be(branchZone);
    }
}
