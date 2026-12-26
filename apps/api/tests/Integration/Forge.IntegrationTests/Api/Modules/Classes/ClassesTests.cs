using System.Net;
using System.Text.Json;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Classes;

/// <summary>
/// Classes, bookings and the attendance list served by Forge.Modules.Classes, restating classes.ts: write validation
/// order, delivery normalization, If-Match, capacity conflicts, role scoping (trainer, member), keyset paging, class
/// cancellation, booking creation and late cancellation with waitlist promotion, check-ins and overrides, and branch
/// isolation.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ClassesTests(ApiDatabase database) : IAsyncLifetime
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

    private const string CancelBody = """{"status":"cancelled"}""";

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

    private static string At(Duration fromNow) => JsTimestampText(SystemClock.Instance.GetCurrentInstant() + fromNow);

    private static string JsTimestampText(Instant instant) =>
        instant.InUtc().ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);

    private static string Today() => GymCalendar.GymDay("Asia/Kolkata", SystemClock.Instance.GetCurrentInstant());

    private async Task<string> CreateClassAsync(string token, string name, string startsAt, string endsAt, int capacity = 10, string extra = "")
    {
        var created = await SendAsync(
            HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"{{name}}","startsAt":"{{startsAt}}","endsAt":"{{endsAt}}","capacity":{{capacity}}{{extra}}}""");
        created.Status.Should().Be(HttpStatusCode.Created, created.Body.ToString());
        return created.Body.GetProperty("id").GetString()!;
    }

    /// <summary>A member in the branch; with <paramref name="cover"/>, an active membership from 30 days ago to 30 days ahead.</summary>
    private async Task<string> SeedMemberAsync(SeededSession owner, string status = "active", bool cover = true)
    {
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Class','Member',false,@status,1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "C" + Random.Shared.Next(100000, 999999)), ("status", status));
        if (cover)
        {
            var plan = await SendAsync(HttpMethod.Post, "/api/v1/plans", owner.RawToken, """{"name":"Cover","durationDays":60,"priceMinor":100000}""");
            await database.ExecuteAsync(
                """
                INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
                VALUES (@s,@b,@m,@v,(@today::date - 30),(@today::date + 30),'active',100000,'INR',@u,now())
                """,
                ("s", "ms_" + Guid.NewGuid().ToString("N")), ("b", owner.BranchId), ("m", memberId),
                ("v", plan.Body.GetProperty("currentVersion").GetProperty("id").GetString()), ("today", Today()), ("u", owner.UserId));
        }

        return memberId;
    }

    private async Task<string> SeedBookingAsync(SeededSession owner, string classId, string memberId, string status, int? seq = null, int secondsAgo = 60)
    {
        var id = "bkg_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,waitlist_seq,late_cancel,created_by,created_at)
            VALUES (@id,@b,@c,@m,@s,@seq,false,@u,now() - make_interval(secs=>@ago))
            """,
            ("id", id), ("b", owner.BranchId), ("c", classId), ("m", memberId), ("s", status), ("seq", seq), ("u", owner.UserId), ("ago", secondsAgo));
        return id;
    }

    [Fact]
    public async Task Class_writes_validate_in_order_and_normalize_meeting_links()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var start = At(Duration.FromDays(2));
        var end = At(Duration.FromDays(2) + Duration.FromHours(1));

        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, """{"startsAt":"x"}""")).Body)
            .Should().Be("name is required and must be at most 200 characters.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, """{"name":"Yoga","startsAt":"2026-12-20"}""")).Body)
            .Should().Be("Invalid startsAt.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"Yoga","startsAt":"{{end}}","endsAt":"{{start}}"}""")).Body)
            .Should().Be("Class must end after it starts.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"Yoga","startsAt":"{{start}}","endsAt":"{{end}}","capacity":0}""")).Body)
            .Should().Be("capacity must be a whole number between 1 and 2147483647.");
        var noTrainer = await SendAsync(
            HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"Yoga","startsAt":"{{start}}","endsAt":"{{end}}","capacity":5,"trainerId":"trn_missing","deliveryMode":"teams"}""");
        noTrainer.Status.Should().Be(HttpStatusCode.NotFound, "the trainer is checked before the delivery mode");
        Detail(noTrainer.Body).Should().Be("Trainer not found.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"Yoga","startsAt":"{{start}}","endsAt":"{{end}}","capacity":5,"deliveryMode":"zoom"}""")).Body)
            .Should().Be("A valid HTTPS meeting URL is required.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/classes", token, $$"""{"name":"Yoga","startsAt":"{{start}}","endsAt":"{{end}}","capacity":5,"deliveryMode":"zoom","meetingUrl":"https://meet.google.com/abc"}""")).Body)
            .Should().Be("Enter an HTTPS meeting URL for the selected provider.");

        var created = await SendAsync(
            HttpMethod.Post, "/api/v1/classes", token,
            $$"""{"name":" Morning Yoga ","startsAt":"{{start}}","endsAt":"{{end}}","capacity":12,"deliveryMode":"hybrid","meetingUrl":" https://US02WEB.zoom.us/j/1?pwd=a b","location":"Studio 1"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/classes/{id}");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        created.Body.EnumerateObject().Select(p => p.Name).Should().Equal(
            "id", "name", "trainerId", "startsAt", "endsAt", "capacity", "status", "version", "deliveryMode", "meetingUrl", "location");
        created.Body.GetProperty("name").GetString().Should().Be("Morning Yoga");
        created.Body.GetProperty("startsAt").GetString().Should().Be(start);
        created.Body.GetProperty("meetingUrl").GetString().Should().Be("https://us02web.zoom.us/j/1?pwd=a%20b");
        created.Body.GetProperty("status").GetString().Should().Be("scheduled");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action='class.created' AND entity_id=@e", null, ("e", id))).Should().Be(1);

        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", token, """{"name":"Evening"}""")).Status.Should().Be((HttpStatusCode)428);
        var renamed = await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", token, """{"name":"Evening Yoga","deliveryMode":"in_person"}""", "\"1\"");
        renamed.Status.Should().Be(HttpStatusCode.OK);
        renamed.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        renamed.Body.GetProperty("capacity").GetInt32().Should().Be(12, "omitted fields keep their stored values");
        renamed.Body.GetProperty("meetingUrl").ValueKind.Should().Be(JsonValueKind.Null);
        renamed.Body.GetProperty("location").GetString().Should().Be("Studio 1");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", token, """{"name":"Stale"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);

        var first = await SeedMemberAsync(owner, cover: false);
        var second = await SeedMemberAsync(owner, cover: false);
        await SeedBookingAsync(owner, id, first, "booked");
        await SeedBookingAsync(owner, id, second, "booked");
        var shrink = await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", token, """{"capacity":1}""", "\"2\"");
        shrink.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(shrink.Body).Should().Be("Capacity is below the number of current bookings.");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", token, """{"capacity":2}""", "\"2\"")).Status.Should().Be(HttpStatusCode.OK);

        var fetched = await SendAsync(HttpMethod.Get, $"/api/v1/classes/{id}", token);
        fetched.Response.Headers.ETag!.Tag.Should().Be("\"3\"");
        fetched.Body.GetProperty("name").GetString().Should().Be("Evening Yoga");
    }

    [Fact]
    public async Task Schedule_pages_filters_and_scopes_by_role()
    {
        var owner = await database.SeedSessionAsync();
        var trainer = await SendAsync(HttpMethod.Post, "/api/v1/trainers", owner.RawToken, """{"name":"Coach"}""");
        var trainerId = trainer.Body.GetProperty("id").GetString()!;
        var day = Duration.FromDays(3);
        var a = await CreateClassAsync(owner.RawToken, "A", At(day), At(day + Duration.FromHours(1)), extra: $$""","trainerId":"{{trainerId}}","deliveryMode":"google_meet","meetingUrl":"https://meet.google.com/a" """);
        var b = await CreateClassAsync(owner.RawToken, "B", At(day + Duration.FromHours(2)), At(day + Duration.FromHours(3)));
        var c = await CreateClassAsync(owner.RawToken, "C", At(day + Duration.FromHours(4)), At(day + Duration.FromHours(5)), capacity: 1);
        await CreateClassAsync(owner.RawToken, "Later", At(Duration.FromDays(20)), At(Duration.FromDays(20) + Duration.FromHours(1)));
        var member = await SeedMemberAsync(owner, cover: false);
        await SeedBookingAsync(owner, c, member, "booked");
        await SeedBookingAsync(owner, c, await SeedMemberAsync(owner, cover: false), "waitlisted", seq: 1);

        var to = GymCalendar.AddDays(Today(), 10);
        var first = await SendAsync(HttpMethod.Get, $"/api/v1/classes?to={to}&limit=2", owner.RawToken);
        first.Status.Should().Be(HttpStatusCode.OK);
        first.Body.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetString()).Should().Equal(a, b);
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        var second = await SendAsync(HttpMethod.Get, $"/api/v1/classes?to={to}&limit=2&cursor={Uri.EscapeDataString(cursor)}", owner.RawToken);
        var last = second.Body.GetProperty("items").EnumerateArray().Single();
        last.GetProperty("id").GetString().Should().Be(c);
        last.GetProperty("bookedCount").GetInt32().Should().Be(1);
        last.GetProperty("waitlistCount").GetInt32().Should().Be(1);
        second.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/classes?from=2026-13-01", owner.RawToken)).Body).Should().Be("Invalid from. Use YYYY-MM-DD.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/classes?trainerId={trainerId}", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(1);

        var coach = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET trainer_id=@t WHERE id=@u", ("t", trainerId), ("u", coach.UserId));
        (await SendAsync(HttpMethod.Get, "/api/v1/classes", coach.RawToken)).Body.GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("id").GetString()).Should().Equal(a);
        Detail((await SendAsync(HttpMethod.Get, $"/api/v1/classes/{b}", coach.RawToken)).Body).Should().Be("Class not found.");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{a}", coach.RawToken, CancelBody, "\"1\"")).Status.Should().Be(HttpStatusCode.Forbidden);

        var portal = await database.SeedSessionAsync(new SessionSeed { Role = "member", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET member_id=@m WHERE id=@u", ("m", member), ("u", portal.UserId));
        (await SendAsync(HttpMethod.Get, $"/api/v1/classes/{a}", portal.RawToken)).Body.GetProperty("meetingUrl").ValueKind.Should().Be(JsonValueKind.Null);
        await SeedBookingAsync(owner, a, member, "booked");
        (await SendAsync(HttpMethod.Get, $"/api/v1/classes/{a}", portal.RawToken)).Body.GetProperty("meetingUrl").GetString().Should().Be("https://meet.google.com/a");
        var listed = (await SendAsync(HttpMethod.Get, $"/api/v1/classes?to={to}", portal.RawToken)).Body.GetProperty("items");
        listed[0].GetProperty("meetingUrl").GetString().Should().Be("https://meet.google.com/a");
        // A member sees only their own booking in the class, staff see the roster.
        var own = await SendAsync(HttpMethod.Get, $"/api/v1/classes/{c}", portal.RawToken);
        own.Body.GetProperty("bookings").EnumerateArray().Single().GetProperty("memberId").GetString().Should().Be(member);
        var all = await SendAsync(HttpMethod.Get, $"/api/v1/classes/{c}", owner.RawToken);
        all.Body.GetProperty("bookings").EnumerateArray().Select(x => x.GetProperty("status").GetString()).Should().Equal("booked", "waitlisted");
        all.Body.GetProperty("bookings")[0].EnumerateObject().Select(p => p.Name).Should().Equal(
            "id", "branchId", "classId", "memberId", "status", "waitlistSeq", "skipReason", "lateCancel", "createdBy", "createdAt", "cancelledAt",
            "memberCode", "memberName");
        var roster = all.Body.GetProperty("bookings").EnumerateArray().Single(x => x.GetProperty("memberId").GetString() == member);
        roster.GetProperty("memberCode").GetString().Should().StartWith("C");
        roster.GetProperty("memberName").GetString().Should().Be("Class Member");
    }

    [Fact]
    public async Task Cancelling_a_class_closes_open_bookings()
    {
        var owner = await database.SeedSessionAsync();
        var id = await CreateClassAsync(owner.RawToken, "Spin", At(Duration.FromDays(1)), At(Duration.FromDays(1) + Duration.FromHours(1)));
        var member = await SeedMemberAsync(owner, cover: false);
        await SeedBookingAsync(owner, id, member, "booked");
        await SeedBookingAsync(owner, id, member, "cancelled");
        var waiting = await SeedMemberAsync(owner, cover: false);
        await SeedBookingAsync(owner, id, waiting, "waitlisted", seq: 1);

        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, CancelBody)).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, CancelBody, "\"9\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        Detail((await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, """{"status":"scheduled"}""", "\"1\"")).Body).Should().Be("Invalid status.");
        var cancelled = await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, """{"status":"cancelled","name":"Ignored"}""", "\"1\"");
        cancelled.Status.Should().Be(HttpStatusCode.OK);
        cancelled.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        cancelled.Body.GetProperty("status").GetString().Should().Be("cancelled");
        cancelled.Body.GetProperty("name").GetString().Should().Be("Spin", "cancelling changes nothing else");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.bookings WHERE class_id=@c AND status='cancelled'", null, ("c", id))).Should().Be(3);
        (await database.ScalarAsync<string>(
            "SELECT metadata->>'affectedCount' FROM forge.audit_events WHERE action='class.cancelled' AND entity_id=@e", null, ("e", id))).Should().Be("2");

        var again = await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, CancelBody, "\"2\"");
        again.Body.GetProperty("version").GetInt32().Should().Be(2);
        (await SendAsync(HttpMethod.Get, $"/api/v1/classes/{id}", owner.RawToken)).Body.GetProperty("version").GetInt32().Should().Be(2, "a second cancel changes nothing");

        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", other, CancelBody, "\"2\"")).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Raising_capacity_promotes_the_waitlist_before_new_bookings()
    {
        var owner = await database.SeedSessionAsync();
        var id = await CreateClassAsync(owner.RawToken, "Row", At(Duration.FromDays(1)), At(Duration.FromDays(1) + Duration.FromHours(1)), capacity: 1);
        await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "booked", secondsAgo: 300);
        var first = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 1, secondsAgo: 240);
        var uncovered = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner, cover: false), "waitlisted", seq: 2, secondsAgo: 180);
        var second = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 3, secondsAgo: 120);
        var behind = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 4, secondsAgo: 60);

        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, """{"capacity":3}""", "\"1\"")).Status.Should().Be(HttpStatusCode.OK);

        async Task<string> Status(string booking) =>
            (await database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", booking)))!;
        (await Status(first)).Should().Be("booked");
        (await Status(uncovered)).Should().Be("skipped");
        (await Status(second)).Should().Be("booked");
        (await Status(behind)).Should().Be("waitlisted", "only the two added seats are filled");
    }

    [Fact]
    public async Task Saving_a_class_fills_free_seats_left_beside_a_waitlist()
    {
        var owner = await database.SeedSessionAsync();
        var id = await CreateClassAsync(owner.RawToken, "Yoga", At(Duration.FromDays(1)), At(Duration.FromDays(1) + Duration.FromHours(1)), capacity: 2);
        await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "booked", secondsAgo: 300);
        var first = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 1, secondsAgo: 240);
        var behind = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 2, secondsAgo: 120);

        (await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{id}", owner.RawToken, """{"name":"Yoga flow"}""", "\"1\"")).Status.Should().Be(HttpStatusCode.OK);

        (await database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", first))).Should().Be("booked");
        (await database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", behind)))
            .Should().Be("waitlisted", "only the one free seat is filled");
    }

    [Fact]
    public async Task Cancelling_a_booking_promotes_the_first_eligible_waitlisted_member()
    {
        var owner = await database.SeedSessionAsync();
        var id = await CreateClassAsync(owner.RawToken, "HIIT", At(Duration.FromDays(1)), At(Duration.FromDays(1) + Duration.FromHours(1)), capacity: 1);
        var booked = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "booked", secondsAgo: 300);
        var anonymized = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner, status: "anonymized"), "waitlisted", seq: 1, secondsAgo: 240);
        var uncovered = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner, cover: false), "waitlisted", seq: 2, secondsAgo: 180);
        var eligible = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 3, secondsAgo: 120);
        var behind = await SeedBookingAsync(owner, id, await SeedMemberAsync(owner), "waitlisted", seq: 4, secondsAgo: 60);

        var cancelled = await SendAsync(HttpMethod.Post, $"/api/v1/bookings/{booked}/cancel", owner.RawToken);
        cancelled.Status.Should().Be(HttpStatusCode.OK);
        cancelled.Body.GetRawText().Should().Be($$"""{"id":"{{booked}}","status":"cancelled","lateCancel":false,"promotedBookingId":"{{eligible}}"}""");
        (await database.ScalarAsync<string>("SELECT skip_reason FROM forge.bookings WHERE id=@id", null, ("id", anonymized))).Should().Be("Member anonymized");
        (await database.ScalarAsync<string>("SELECT skip_reason FROM forge.bookings WHERE id=@id", null, ("id", uncovered)))
            .Should().Be("No eligible membership covering class date");
        (await database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", eligible))).Should().Be("booked");
        (await database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", behind))).Should().Be("waitlisted");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action IN ('booking.waitlist_skipped','booking.waitlist_promoted') AND entity_id IN (@a,@b,@c)",
            null, ("a", anonymized), ("b", uncovered), ("c", eligible))).Should().Be(3);

        var closed = await SendAsync(HttpMethod.Post, $"/api/v1/bookings/{booked}/cancel", owner.RawToken);
        closed.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(closed.Body).Should().Be("Booking is already closed.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/bookings/bkg_missing/cancel", owner.RawToken)).Body).Should().Be("Booking not found.");

        var soon = await CreateClassAsync(owner.RawToken, "Soon", At(Duration.FromMinutes(90)), At(Duration.FromMinutes(150)));
        var late = await SeedBookingAsync(owner, soon, await SeedMemberAsync(owner, cover: false), "booked");
        (await SendAsync(HttpMethod.Post, $"/api/v1/bookings/{late}/cancel", owner.RawToken)).Body.GetProperty("lateCancel").GetBoolean().Should().BeTrue();
        (await database.ScalarAsync<bool>("SELECT late_cancel FROM forge.bookings WHERE id=@id", null, ("id", late))).Should().BeTrue();

        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Post, $"/api/v1/bookings/{behind}/cancel", other)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Attendance_lists_newest_first_with_filters()
    {
        var owner = await database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner, cover: false);
        for (var i = 0; i < 3; i++)
        {
            await database.ExecuteAsync(
                """
                INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,override_reason,created_at)
                VALUES (@id,@b,@m,now() - make_interval(hours=>@h),(now() - make_interval(hours=>@h))::date,@s,@u,@r,now())
                """,
                ("id", $"att_{i}_{Guid.NewGuid():N}"), ("b", owner.BranchId), ("m", member), ("h", i * 30), ("s", i == 2 ? "manual_override" : "desk"),
                ("u", owner.UserId), ("r", i == 2 ? "Card at home" : null));
        }

        var first = await SendAsync(HttpMethod.Get, "/api/v1/attendance?limit=2", owner.RawToken);
        first.Status.Should().Be(HttpStatusCode.OK);
        var items = first.Body.GetProperty("items");
        items.GetArrayLength().Should().Be(2);
        items[0].EnumerateObject().Select(p => p.Name).Should().Equal(
            "id", "memberId", "memberCode", "memberName", "checkedInAt", "gymDay", "source", "overrideReason");
        items[0].GetProperty("memberName").GetString().Should().Be("Class Member");
        var rest = await SendAsync(HttpMethod.Get, $"/api/v1/attendance?limit=2&cursor={Uri.EscapeDataString(first.Body.GetProperty("nextCursor").GetString()!)}", owner.RawToken);
        rest.Body.GetProperty("items")[0].GetProperty("overrideReason").GetString().Should().Be("Card at home");
        (await SendAsync(HttpMethod.Get, "/api/v1/attendance?source=manual_override", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        (await SendAsync(HttpMethod.Get, $"/api/v1/attendance?memberId={member}&q=class", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(3);
        (await SendAsync(HttpMethod.Get, "/api/v1/attendance?from=2999-01-01", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        Detail((await SendAsync(HttpMethod.Get, "/api/v1/attendance?page=2", owner.RawToken)).Body).Should().Be("Unknown query parameter: page");

        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        (await SendAsync(HttpMethod.Get, "/api/v1/attendance", reception.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Get, "/api/v1/attendance", other)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task Check_ins_reject_duplicates_and_uncovered_members_unless_overridden()
    {
        var owner = await database.SeedSessionAsync();
        var covered = await SeedMemberAsync(owner);
        var badSource = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{covered}}","source":"kiosk"}""");
        Detail(badSource.Body).Should().Be("Standard check-in source must be 'desk'.");
        var missing = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, """{"memberId":"mem_missing"}""");
        Detail(missing.Body).Should().Be("Member not found.");

        var first = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{covered}}","source":"desk"}""");
        first.Status.Should().Be(HttpStatusCode.Created);
        var id = first.Body.GetProperty("id").GetString()!;
        first.Response.Headers.Location!.ToString().Should().Be($"/api/v1/attendance/{id}");
        first.Body.EnumerateObject().Select(p => p.Name).Should()
            .Equal("id", "memberId", "checkedInAt", "gymDay", "source", "accessStatus", "outstandingMinor", "currency");
        first.Body.GetProperty("gymDay").GetString().Should().Be(Today());
        first.Body.GetProperty("accessStatus").GetString().Should().Be("active");
        first.Body.GetProperty("outstandingMinor").GetInt64().Should().Be(0);
        var duplicate = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{covered}}"}""");
        duplicate.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(duplicate.Body).Should().Be($"Duplicate check-in rejected. Prior check-in at {first.Body.GetProperty("checkedInAt").GetString()}.");

        var lapsed = await SeedMemberAsync(owner, cover: false);
        var denied = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{lapsed}}"}""");
        denied.Status.Should().Be(HttpStatusCode.Forbidden);
        denied.Body.GetProperty("type").GetString().Should().EndWith("no-active-membership");
        var noReason = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{lapsed}}","overrideReason":""}""");
        Detail(noReason.Body).Should().Be("reason is required and must be at most 300 characters.");
        var overridden = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{lapsed}}","overrideReason":"Paying today"}""");
        overridden.Status.Should().Be(HttpStatusCode.Created);
        overridden.Body.GetProperty("source").GetString().Should().Be("manual_override");
        overridden.Body.GetProperty("accessStatus").GetString().Should().Be("override");
        (await database.ScalarAsync<string>(
            "SELECT override_reason FROM forge.attendance WHERE id=@a", null, ("a", overridden.Body.GetProperty("id").GetString()))).Should().Be("Paying today");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE action='attendance.manual_override' AND entity_id=@a", null,
            ("a", overridden.Body.GetProperty("id").GetString()))).Should().Be(1);

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await SendAsync(HttpMethod.Post, "/api/v1/check-ins", desk, """{"memberId":"x","overrideReason":"r"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        var anonymized = await SeedMemberAsync(owner, status: "anonymized", cover: false);
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{anonymized}}"}""")).Body)
            .Should().Be("Anonymized members cannot check in.");

        // WF-13/14: a suspended member is refused at the desk, even with an override, and cannot book.
        var suspended = await SeedMemberAsync(owner);
        await database.ExecuteAsync(
            "INSERT INTO forge.member_suspensions (id,branch_id,member_id,reason,suspended_at,suspended_by) VALUES (@i,@b,@m,'Unpaid',now(),@u)",
            ("i", "msp_" + Guid.NewGuid().ToString("N")), ("b", owner.BranchId), ("m", suspended), ("u", owner.UserId));
        foreach (var reason in new[] { "null", "\"Paying today\"" })
        {
            var blocked = await SendAsync(HttpMethod.Post, "/api/v1/check-ins", owner.RawToken, $$"""{"memberId":"{{suspended}}","overrideReason":{{reason}}}""");
            blocked.Status.Should().Be(HttpStatusCode.Forbidden);
            blocked.Body.GetProperty("type").GetString().Should().EndWith("member-suspended");
            Detail(blocked.Body).Should().Be("Member is suspended.");
        }

        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.attendance WHERE member_id=@m", null, ("m", suspended))).Should().Be(0);
    }

    [Fact]
    public async Task Bookings_fill_the_class_then_waitlist_and_replay_open_bookings()
    {
        var owner = await database.SeedSessionAsync();
        var classId = await CreateClassAsync(owner.RawToken, "Spin", At(Duration.FromHours(26)), At(Duration.FromHours(27)), capacity: 1);
        var first = await SeedMemberAsync(owner);
        var second = await SeedMemberAsync(owner);
        var uncovered = await SeedMemberAsync(owner, cover: false);

        var noKey = await BookAsync(owner.RawToken, classId, first, key: null);
        Detail(noKey.Body).Should().Be("A valid Idempotency-Key header is required.");
        var booked = await BookAsync(owner.RawToken, classId, first);
        booked.Status.Should().Be(HttpStatusCode.Created);
        booked.Response.Headers.Location!.ToString().Should().Be($"/api/v1/classes/{classId}");
        booked.Body.EnumerateObject().Select(p => p.Name).Should().Equal("id", "classId", "memberId", "status", "waitlistPosition");
        booked.Body.GetProperty("status").GetString().Should().Be("booked");
        booked.Body.GetProperty("waitlistPosition").ValueKind.Should().Be(JsonValueKind.Null);
        var open = await BookAsync(owner.RawToken, classId, first);
        open.Status.Should().Be(HttpStatusCode.OK);
        open.Body.GetProperty("id").GetString().Should().Be(booked.Body.GetProperty("id").GetString());

        var waitlisted = await BookAsync(owner.RawToken, classId, second);
        waitlisted.Body.GetProperty("status").GetString().Should().Be("waitlisted");
        waitlisted.Body.GetProperty("waitlistPosition").GetInt32().Should().Be(1);
        Detail((await BookAsync(owner.RawToken, classId, uncovered)).Body)
            .Should().Be("Member does not hold an active or scheduled membership covering the class date.");

        var far = await CreateClassAsync(owner.RawToken, "Far", At(Duration.FromDays(20)), At(Duration.FromDays(20) + Duration.FromHours(1)));
        Detail((await BookAsync(owner.RawToken, far, first)).Body).Should().Be("Class booking is outside the allowed 14-day window.");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'policies','{"bookingWindowDays":30}'::jsonb,1,@u,now())
            ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value
            """,
            ("b", owner.BranchId), ("u", owner.UserId));
        (await BookAsync(owner.RawToken, far, first)).Status.Should().Be(HttpStatusCode.Created);

        await SendAsync(HttpMethod.Patch, $"/api/v1/classes/{far}", owner.RawToken, CancelBody, "\"1\"");
        Detail((await BookAsync(owner.RawToken, far, second)).Body).Should().Be("Class is cancelled.");
        var (other, _, _) = await database.CreateSessionAsync();
        Detail((await BookAsync(other, classId, first)).Body).Should().Be("Member not found.");
    }

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> BookAsync(
        string token, string classId, string memberId, string? key = "")
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/bookings");
        request.WithSessionAndCsrf(token).Json($$"""{"classId":"{{classId}}","memberId":"{{memberId}}"}""");
        if (key is not null)
        {
            request.Headers.Add("Idempotency-Key", key.Length == 0 ? Guid.NewGuid().ToString() : key);
        }

        var response = await _client.SendAsync(request);
        return (response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone(), response);
    }
}
