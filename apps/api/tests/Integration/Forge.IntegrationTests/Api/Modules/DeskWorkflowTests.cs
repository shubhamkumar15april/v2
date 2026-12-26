using System.Net;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>
/// Workflow gaps closed on 2026-12-24 (docs/audit/WORKFLOWS.md), restating the BFF: class attendance (WF-35), members who left
/// (WF-04), planned freezes, the auto-renew state, delivery costs (WF-51) and trainers whose login is switched off (WF-38/45).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class DeskWorkflowTests(ApiDatabase database) : ApiModuleTest(database)
{
    private async Task<string> SeedClassAsync(string branchId, Duration startsIn, int capacity = 5, string status = "scheduled")
    {
        var id = NewId("cls");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at,delivery_mode)
            VALUES (@c,@b,'Spin',@s::timestamptz,@s::timestamptz + interval '1 hour',@cap,@st,1,'seed',now(),'in_person')
            """,
            ("c", id), ("b", branchId), ("s", At(startsIn)), ("cap", capacity), ("st", status));
        return id;
    }

    private async Task<string> SeedBookingAsync(string branchId, string classId, string memberId, string status = "booked")
    {
        var id = NewId("bkg");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at,waitlist_seq)
            VALUES (@i,@b,@c,@m,@s,false,'seed',now(),CASE WHEN @s='waitlisted' THEN 1 END)
            """,
            ("i", id), ("b", branchId), ("c", classId), ("m", memberId), ("s", status));
        return id;
    }

    private Task<ApiResult> MarkAsync(SeededSession session, string classId, string json, string version = "\"1\"") =>
        SendAsync(HttpMethod.Patch, $"/classes/{classId}", session, $$"""{"attendance":{{json}}}""", version);

    [Fact]
    public async Task Attendance_is_marked_once_the_class_has_started_and_keeps_the_seats_taken()
    {
        var desk = await Database.SeedSessionAsync(new SessionSeed { Role = "reception" });
        var classId = await SeedClassAsync(desk.BranchId, Duration.FromMinutes(-10), capacity: 2);
        var came = await SeedBookingAsync(desk.BranchId, classId, await SeedMemberAsync(desk.BranchId));
        var missed = await SeedBookingAsync(desk.BranchId, classId, await SeedMemberAsync(desk.BranchId, "Bina"));
        var waiting = await SeedBookingAsync(desk.BranchId, classId, await SeedMemberAsync(desk.BranchId, "Chitra"), "waitlisted");

        var marked = await MarkAsync(desk, classId, $$"""[{"bookingId":"{{came}}","status":"attended"},{"bookingId":"{{missed}}","status":"no_show"}]""");
        marked.Status.Should().Be(HttpStatusCode.OK, marked.Body.ToString());
        marked.Number("version").Should().Be(1, "marking who came leaves the class itself alone, so two people can mark it");

        var detail = await GetAsync($"/classes/{classId}", desk);
        detail.Body.GetProperty("bookings").EnumerateArray().ToDictionary(b => b.GetProperty("id").GetString()!, b => b.GetProperty("status").GetString())
            .Should().BeEquivalentTo(new Dictionary<string, string?> { [came] = "attended", [missed] = "no_show", [waiting] = "waitlisted" });
        (await GetAsync("/classes?from=" + Day(-1), desk)).Body.GetProperty("items").EnumerateArray()
            .Single(c => c.GetProperty("id").GetString() == classId).GetProperty("bookedCount").GetInt32().Should().Be(2);
        (await Database.ScalarAsync<string>(
            "SELECT metadata::text FROM forge.audit_events WHERE action='class.attendance_marked' AND entity_id=@c", null, ("c", classId)))
            .Should().Contain("\"attended\": 1").And.Contain("\"noShow\": 1");

        (await MarkAsync(desk, classId, $$"""[{"bookingId":"{{came}}","status":"booked"}]""")).Status.Should().Be(HttpStatusCode.OK, "a mark can be taken back");
        (await MarkAsync(desk, classId, $$"""[{"bookingId":"{{waiting}}","status":"attended"}]""")).Detail.Should().Be("Booking not found.");
        (await MarkAsync(desk, classId, "[]")).Detail.Should().Be("attendance must list 1 to 500 bookings.");

        var later = await SeedClassAsync(desk.BranchId, Duration.FromHours(1));
        (await MarkAsync(desk, later, $$"""[{"bookingId":"{{came}}","status":"attended"}]""")).Detail
            .Should().Be("Attendance can be marked once the class has started.");
        var cancelled = await SeedClassAsync(desk.BranchId, Duration.FromHours(-1), status: "cancelled");
        (await MarkAsync(desk, cancelled, $$"""[{"bookingId":"{{came}}","status":"attended"}]""")).Detail.Should().Be("Class is cancelled.");

        var other = await Database.SeedSessionAsync(new SessionSeed { Role = "owner" });
        (await MarkAsync(other, classId, $$"""[{"bookingId":"{{came}}","status":"attended"}]""")).Status.Should().Be(HttpStatusCode.NotFound);
        var trainer = await ColleagueAsync(desk, "trainer");
        (await MarkAsync(trainer, classId, $$"""[{"bookingId":"{{came}}","status":"attended"}]""")).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task A_member_who_left_is_out_of_the_lists_until_they_take_a_plan_again()
    {
        var manager = await Database.SeedSessionAsync(new SessionSeed { Role = "manager" });
        var desk = await ColleagueAsync(manager, "reception");
        var member = await SeedMemberAsync(manager.BranchId, "Zubin");
        await Database.ExecuteAsync("UPDATE forge.members SET allow_duplicate_phone=false WHERE id=@m", ("m", member));
        var (_, version) = await SeedPlanAsync(manager.BranchId);
        var membership = await SeedMembershipAsync(manager.BranchId, member, version, -5, 20);
        Task<ApiResult> Set(SeededSession who, string status, string tag) =>
            SendAsync(HttpMethod.Patch, $"/members/{member}", who, $$"""{"status":"{{status}}"}""", tag);
        async Task<bool> Listed(string query) =>
            (await GetAsync("/members" + query, desk)).Body.GetProperty("items").EnumerateArray().Any(m => m.GetProperty("id").GetString() == member);

        (await Set(desk, "inactive", "\"1\"")).Detail.Should().Be("Only Owners and Managers can change a member's status.");
        var running = await Set(manager, "inactive", "\"1\"");
        running.Status.Should().Be(HttpStatusCode.Conflict);
        running.Code.Should().Be("membership-active");

        await Database.ExecuteAsync("UPDATE forge.memberships SET status='cancelled' WHERE id=@m", ("m", membership));
        var left = await Set(manager, "inactive", "\"1\"");
        left.Status.Should().Be(HttpStatusCode.OK, left.Body.ToString());
        left.Text("status").Should().Be("inactive");
        left.Text("firstName").Should().Be("Zubin", "the other details stay");
        (await GetAsync($"/members/{member}", desk)).Text("accessStatus").Should().Be("inactive");
        (await Listed(string.Empty)).Should().BeFalse();
        (await Listed("?status=inactive")).Should().BeTrue();
        (await Listed("?q=zubin")).Should().BeTrue("a search still finds them, so nobody enters them twice");
        (await Listed("?status=expired")).Should().BeFalse();

        var enrolled = await PostAsync(
            "/enrollments", desk, $$"""{"memberId":"{{member}}","planVersionId":"{{version}}","startDate":"{{Today}}"}""", NewId("key"));
        enrolled.Status.Should().Be(HttpStatusCode.Created, enrolled.Body.ToString());
        (await GetAsync($"/members/{member}", desk)).Text("accessStatus").Should().Be("active");
        (await CountAsync("forge.audit_events WHERE action='member.deactivated' AND entity_id=@m", ("m", member))).Should().Be(1);
    }

    [Fact]
    public async Task A_planned_freeze_is_shown_and_can_be_called_off()
    {
        var desk = await Database.SeedSessionAsync(new SessionSeed { Role = "reception" });
        var member = await SeedMemberAsync(desk.BranchId);
        var (_, version) = await SeedPlanAsync(desk.BranchId);
        var membership = await SeedMembershipAsync(desk.BranchId, member, version, -5, 25, autoRenew: true);
        async Task<System.Text.Json.JsonElement> Shown() => (await GetAsync($"/members/{member}", desk)).Body.GetProperty("memberships")[0];

        (await Shown()).GetProperty("autoRenew").GetBoolean().Should().BeTrue();
        (await Shown()).GetProperty("freeze").ValueKind.Should().Be(System.Text.Json.JsonValueKind.Null);
        var planned = await SendAsync(
            HttpMethod.Patch, $"/memberships/{membership}", desk,
            $$$"""{"freeze":{"startDate":"{{{Day(3)}}}","plannedResumeDate":"{{{Day(10)}}}","reason":"Travel"}}""");
        planned.Status.Should().Be(HttpStatusCode.OK, planned.Body.ToString());
        (await Shown()).GetProperty("freeze").GetProperty("status").GetString().Should().Be("scheduled");
        (await Shown()).GetProperty("freeze").GetProperty("startDate").GetString().Should().Be(Day(3));

        var calledOff = await SendAsync(HttpMethod.Patch, $"/memberships/{membership}", desk, """{"freeze":null}""");
        calledOff.Status.Should().Be(HttpStatusCode.OK, calledOff.Body.ToString());
        (await Shown()).GetProperty("freeze").ValueKind.Should().Be(System.Text.Json.JsonValueKind.Null);
        (await Shown()).GetProperty("endDate").GetString().Should().Be(Day(25), "nothing had changed yet");
        (await Shown()).GetProperty("status").GetString().Should().Be("active");
        (await CountAsync("forge.membership_events WHERE membership_id=@m AND type='freeze_cancelled'", ("m", membership))).Should().Be(1);
        (await SendAsync(HttpMethod.Patch, $"/memberships/{membership}", desk, """{"freeze":null}""")).Status.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_delivery_with_a_cost_adds_the_stock_and_its_expense_together()
    {
        var owner = await Database.SeedSessionAsync(new SessionSeed { Role = "owner" });
        var item = (await PostAsync(
            "/inventory", owner, """{"name":"Towel","category":"Gear","unit":"pcs","reorderThreshold":2,"supplier":"Acme","unitCostMinor":5000}""")).Text("id");
        Task<ApiResult> Move(string json) => PostAsync($"/inventory/{item}/movements", owner, json, NewId("key"));

        var delivery = await Move("""{"delta":10,"reason":"received","cost":{"amountMinor":50000,"reference":"B-77"}}""");
        delivery.Status.Should().Be(HttpStatusCode.Created, delivery.Body.ToString());
        delivery.Number("onHand").Should().Be(10);
        (await Database.ScalarAsync<string>(
            "SELECT category || '|' || amount_minor || '|' || supplier || '|' || reference || '|' || expense_date FROM forge.expenses WHERE id=@e",
            null, ("e", delivery.Text("expenseId")))).Should().Be($"Stock purchase|50000|Acme|B-77|{Today}");

        (await Move("""{"delta":3,"reason":"received"}""")).Body.GetProperty("expenseId").ValueKind.Should().Be(System.Text.Json.JsonValueKind.Null);
        (await Move("""{"delta":-1,"reason":"issued","cost":{"amountMinor":1}}""")).Detail.Should().Be("Only stock coming in can have a cost.");
        (await Move("""{"delta":5,"reason":"received","cost":{"amountMinor":0}}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await CountAsync("forge.expenses WHERE branch_id=@b", ("b", owner.BranchId))).Should().Be(1);
        (await CountAsync("forge.inventory_movements WHERE item_id=@i", ("i", item))).Should().Be(2, "a refused cost leaves no movement behind");
    }
}
