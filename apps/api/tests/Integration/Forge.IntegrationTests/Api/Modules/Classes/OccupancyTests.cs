using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Classes;

/// <summary>Check-out and occupancy of frontdesk.ts served by Forge.Modules.Classes.</summary>
[Collection(ApiCollection.Name)]
public sealed class OccupancyTests(ApiDatabase database) : ApiModuleTest(database)
{
    private async Task<string> SeedCheckInAsync(string branchId, string memberId, string at = "now() - interval '1 minute'")
    {
        var id = NewId("att");
        await Database.ExecuteAsync(
            $"""
            INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
            VALUES (@a,@b,@m,{at},@day::date,'manual','seed',now())
            """,
            ("a", id), ("b", branchId), ("m", memberId), ("day", Today));
        return id;
    }

    private async Task<JsonElement> OccupancyAsync(SeededSession session) => (await GetAsync("/attendance", session)).Body.GetProperty("occupancy");

    [Fact]
    public async Task Check_out_is_recorded_once_and_empties_the_floor()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        var asha = await SeedMemberAsync(owner.BranchId);
        var ravi = await SeedMemberAsync(owner.BranchId, "Ravi");
        var checkIn = await SeedCheckInAsync(owner.BranchId, asha);
        await SeedCheckInAsync(owner.BranchId, ravi, "now() - interval '2 minutes'");

        var before = await OccupancyAsync(desk);
        before.GetProperty("gymDay").GetString().Should().Be(Today);
        before.GetProperty("checkedIn").GetInt32().Should().Be(2);
        before.GetProperty("inside").GetInt32().Should().Be(2);
        before.GetProperty("present")[0].GetProperty("memberName").GetString().Should().Be("Asha Rao");

        var page = await GetAsync("/attendance?limit=1", desk);
        page.Body.GetProperty("occupancy").GetProperty("inside").GetInt32().Should().Be(2, "it counts everyone, not the page");
        var next = await GetAsync($"/attendance?limit=1&cursor={Uri.EscapeDataString(page.Text("nextCursor")!)}", desk);
        next.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        next.Body.GetProperty("occupancy").ValueKind.Should().Be(JsonValueKind.Null, "load more does not repeat it");

        var left = await PostAsync($"/check-ins/{checkIn}/check-out", desk);
        left.Status.Should().Be(HttpStatusCode.OK, left.Body.ToString());
        left.Text("attendanceId").Should().Be(checkIn);
        left.Text("memberId").Should().Be(asha);
        string.CompareOrdinal(left.Text("checkedOutAt"), left.Text("checkedInAt")).Should().BePositive();
        var again = await PostAsync($"/check-ins/{checkIn}/check-out", desk);
        again.Code.Should().Be("already-checked-out");
        again.Detail.Should().Be("Member is already checked out.");

        var after = await OccupancyAsync(desk);
        after.GetProperty("checkedIn").GetInt32().Should().Be(2);
        after.GetProperty("inside").GetInt32().Should().Be(1);
        after.GetProperty("present").GetArrayLength().Should().Be(1);
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='attendance.checked_out'", ("b", owner.BranchId))).Should().Be(1);
    }

    [Fact]
    public async Task Parallel_check_outs_record_one_row()
    {
        var owner = await Database.SeedSessionAsync();
        var checkIn = await SeedCheckInAsync(owner.BranchId, await SeedMemberAsync(owner.BranchId));
        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => PostAsync($"/check-ins/{checkIn}/check-out", owner)));
        results.Count(r => r.Status == HttpStatusCode.OK).Should().Be(1);
        results.Count(r => r.Status == HttpStatusCode.Conflict && r.Code == "already-checked-out").Should().Be(3);
    }

    [Fact]
    public async Task Check_out_refuses_a_future_check_in_and_another_branch()
    {
        var owner = await Database.SeedSessionAsync();
        var other = await Database.SeedSessionAsync();
        var checkIn = await SeedCheckInAsync(owner.BranchId, await SeedMemberAsync(owner.BranchId), "now() + interval '5 minutes'");
        (await PostAsync($"/check-ins/{checkIn}/check-out", owner)).Detail.Should().Be("Check-out must be after the check-in time.");
        var foreign = await PostAsync($"/check-ins/{checkIn}/check-out", other);
        foreign.Status.Should().Be(HttpStatusCode.NotFound);
        foreign.Detail.Should().Be("Check-in not found.");
        (await OccupancyAsync(other)).GetProperty("checkedIn").GetInt32().Should().Be(0);
    }
}
