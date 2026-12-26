using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Members;

/// <summary>Suspension of frontdesk.ts and the inactive-member list of renewals.ts served by Forge.Modules.Members.</summary>
[Collection(ApiCollection.Name)]
public sealed class MemberSuspensionsTests(ApiDatabase database) : ApiModuleTest(database)
{
    [Fact]
    public async Task Suspension_blocks_check_in_until_it_is_lifted_and_keeps_history()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        var member = await SeedMemberAsync(owner.BranchId);
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        await SeedMembershipAsync(owner.BranchId, member, version, -5, 25);

        (await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":true}""")).Detail.Should().Be("reason is required and must be at most 300 characters.");
        (await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":"yes","reason":"x"}""")).Detail
            .Should().Be("suspended must be true or false.");
        var lifted = await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":false}""");
        lifted.Code.Should().Be("not-suspended");
        lifted.Detail.Should().Be("Member is not suspended.");

        var suspended = await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":true,"reason":"Unpaid damage"}""");
        suspended.Status.Should().Be(HttpStatusCode.OK);
        suspended.Text("memberId").Should().Be(member);
        suspended.Body.GetProperty("suspended").GetBoolean().Should().BeTrue();
        (await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":true,"reason":"Again"}""")).Code.Should().Be("already-suspended");
        var refused = await PostAsync("/check-ins", desk, $$"""{"memberId":"{{member}}"}""");
        refused.Status.Should().Be(HttpStatusCode.Forbidden);
        refused.Code.Should().Be("member-suspended");

        var open = await GetAsync($"/members/{member}", desk);
        open.Body.GetProperty("suspensions")[0].GetProperty("reason").GetString().Should().Be("Unpaid damage");
        open.Body.GetProperty("suspensions")[0].GetProperty("suspendedAt").GetString().Should().Be(suspended.Text("changedAt"));
        open.Body.GetProperty("suspensions")[0].GetProperty("liftedAt").ValueKind.Should().Be(JsonValueKind.Null);

        var reactivated = await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":false,"note":"Paid"}""");
        reactivated.Status.Should().Be(HttpStatusCode.OK);
        reactivated.Text("id").Should().Be(suspended.Text("id"));
        (await PostAsync("/check-ins", desk, $$"""{"memberId":"{{member}}"}""")).Status.Should().Be(HttpStatusCode.Created);
        var history = await GetAsync($"/members/{member}", desk);
        history.Body.GetProperty("suspensions").GetArrayLength().Should().Be(1);
        history.Body.GetProperty("suspensions")[0].GetProperty("liftNote").GetString().Should().Be("Paid");
        history.Body.GetProperty("suspensions")[0].GetProperty("liftedAt").GetString().Should().Be(reactivated.Text("changedAt"));
    }

    [Fact]
    public async Task Suspension_refuses_anonymized_members_and_other_branches()
    {
        var owner = await Database.SeedSessionAsync();
        var other = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId);
        (await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", other, """{"suspended":true,"reason":"x"}""")).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", other, """{"suspended":false}""")).Status.Should().Be(HttpStatusCode.NotFound);
        (await GetAsync($"/members/{member}", other)).Status.Should().Be(HttpStatusCode.NotFound);
        var gone = await SeedMemberAsync(owner.BranchId, status: "anonymized");
        (await SendAsync(HttpMethod.Put, $"/members/{gone}/suspension", owner, """{"suspended":true,"reason":"x"}""")).Detail.Should().Be("Anonymized members cannot be suspended.");
    }

    [Fact]
    public async Task Inactive_members_have_a_plan_but_no_recent_check_in()
    {
        var owner = await Database.SeedSessionAsync();
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        async Task<string> MemberAsync(string name, int? daysAgo, bool covered = true)
        {
            var id = await SeedMemberAsync(owner.BranchId, name);
            if (covered)
            {
                await SeedMembershipAsync(owner.BranchId, id, version, -40, 20);
            }

            if (daysAgo is { } days)
            {
                await Database.ExecuteAsync(
                    """
                    INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
                    VALUES (@a,@b,@m,now() - make_interval(days=>@d),@day::date,'manual','seed',now())
                    """,
                    ("a", NewId("att")), ("b", owner.BranchId), ("m", id), ("d", days), ("day", Day(-days)));
            }

            return id;
        }

        var never = await MemberAsync("Never", null);
        var lapsed = await MemberAsync("Lapsed", 20);
        await MemberAsync("Regular", 2);
        await MemberAsync("Uncovered", null, covered: false);

        var list = await GetAsync("/members/inactive", owner);
        list.Number("days").Should().Be(14);
        var items = list.Body.GetProperty("items").EnumerateArray().ToList();
        items.Select(i => i.GetProperty("memberId").GetString()).Should().Equal(never, lapsed);
        items[0].GetProperty("lastCheckInAt").ValueKind.Should().Be(JsonValueKind.Null);
        items[0].GetProperty("membershipEndDate").GetString().Should().Be(Day(20));
        (await GetAsync("/members/inactive?days=30", owner)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        foreach (var days in new[] { "0", "366", "abc", "", "1.5" })
        {
            (await GetAsync($"/members/inactive?days={days}", owner)).Detail.Should().Be("days must be a whole number between 1 and 365.");
        }

        (await GetAsync("/members/inactive", await Database.SeedSessionAsync())).Body.GetProperty("items").GetArrayLength().Should().Be(0);
    }
}
