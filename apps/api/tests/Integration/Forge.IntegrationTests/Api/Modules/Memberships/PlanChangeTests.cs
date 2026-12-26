using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Memberships;

/// <summary>Plan change and auto-renew of memberships.ts and renewals.ts served by Forge.Modules.Memberships.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanChangeTests(ApiDatabase database) : ApiModuleTest(database)
{
    private async Task<string> SeedBookingAsync(string branchId, string memberId, int daysAhead)
    {
        var classId = NewId("cls");
        var booking = NewId("bkg");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
            VALUES (@c,@b,'Yoga',now()+make_interval(days=>@d),now()+make_interval(days=>@d,hours=>1),10,'scheduled',1,'seed',now());
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at) VALUES (@k,@b,@c,@m,'booked',false,'seed',now());
            """,
            ("c", classId), ("b", branchId), ("k", booking), ("m", memberId), ("d", daysAhead));
        return booking;
    }

    private Task<string?> StatusAsync(string table, string id) => Database.ScalarAsync<string>($"SELECT status FROM forge.{table} WHERE id=@i", null, ("i", id));

    [Fact]
    public async Task Plan_change_swaps_the_membership_once_and_keeps_covered_bookings()
    {
        var owner = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId);
        var (_, yearly) = await SeedPlanAsync(owner.BranchId, "Yearly", 365);
        var (_, monthly) = await SeedPlanAsync(owner.BranchId, "Monthly", 30, 200000);
        var current = await SeedMembershipAsync(owner.BranchId, member, yearly, -10, 354);
        var covered = await SeedBookingAsync(owner.BranchId, member, 5);
        var uncovered = await SeedBookingAsync(owner.BranchId, member, 60);

        (await PostAsync($"/memberships/{current}/change-plan", owner, "{}", NewId("k"))).Detail
            .Should().Be("planVersionId is required and must be at most 64 characters.");
        (await PostAsync($"/memberships/{current}/change-plan", owner, $$"""{"planVersionId":"{{yearly}}"}""", NewId("k"))).Detail
            .Should().Be("Choose a different plan version.");

        var key = NewId("k");
        var body = $$"""{"planVersionId":"{{monthly}}"}""";
        var changed = await PostAsync($"/memberships/{current}/change-plan", owner, body, key);
        changed.Status.Should().Be(HttpStatusCode.Created, changed.Body.ToString());
        changed.Location.Should().Be($"/api/v1/members/{member}");
        var previous = changed.Body.GetProperty("previousMembership");
        previous.GetProperty("id").GetString().Should().Be(current);
        previous.GetProperty("status").GetString().Should().Be("cancelled");
        previous.GetProperty("endDate").GetString().Should().Be(Today);
        var next = changed.Body.GetProperty("membership");
        next.GetProperty("startDate").GetString().Should().Be(Today);
        next.GetProperty("status").GetString().Should().Be("active");
        changed.Body.GetProperty("invoice").GetProperty("totalMinor").GetInt64().Should().Be(200000);
        (await PostAsync($"/memberships/{current}/change-plan", owner, body, key)).Replays(changed).Should().BeTrue();

        (await StatusAsync("memberships", current)).Should().Be("cancelled");
        (await StatusAsync("bookings", covered)).Should().Be("booked");
        (await StatusAsync("bookings", uncovered)).Should().Be("cancelled");
        (await Database.ScalarAsync<string>(
            "SELECT payload->>'toMembershipId' FROM forge.membership_events WHERE membership_id=@m AND type='plan_changed'", null, ("m", current)))
            .Should().Be(next.GetProperty("id").GetString());
        (await CountAsync("forge.memberships WHERE member_id=@m", ("m", member))).Should().Be(2);
        (await PostAsync($"/memberships/{current}/change-plan", owner, body, NewId("k"))).Code.Should().Be("plan-change-not-allowed");
    }

    [Fact]
    public async Task Plan_change_refuses_a_later_membership_and_another_branch()
    {
        var owner = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId);
        var (_, first) = await SeedPlanAsync(owner.BranchId);
        var (_, second) = await SeedPlanAsync(owner.BranchId, "Gold");
        var current = await SeedMembershipAsync(owner.BranchId, member, first, -5, 24);
        await SeedMembershipAsync(owner.BranchId, member, first, 25, 54, "scheduled");
        var body = $$"""{"planVersionId":"{{second}}"}""";
        var later = await PostAsync($"/memberships/{current}/change-plan", owner, body, NewId("k"));
        later.Code.Should().Be("plan-change-not-allowed");
        later.Detail.Should().Be("Cannot change plan while a later membership exists.");
        (await PostAsync($"/memberships/{current}/change-plan", await Database.SeedSessionAsync(), body, NewId("k"))).Status.Should().Be(HttpStatusCode.NotFound);
        (await StatusAsync("memberships", current)).Should().Be("active");
    }

    [Fact]
    public async Task Auto_renew_flag_is_audited_only_when_it_changes()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        var member = await SeedMemberAsync(owner.BranchId);
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        var active = await SeedMembershipAsync(owner.BranchId, member, version, -5, 24);
        var expired = await SeedMembershipAsync(owner.BranchId, member, version, -60, -31, "expired");

        (await SendAsync(HttpMethod.Patch, $"/memberships/{active}", desk, """{"autoRenew":"yes"}""")).Detail
            .Should().Be("autoRenew must be true or false.");
        for (var i = 0; i < 2; i++)
        {
            var set = await SendAsync(HttpMethod.Patch, $"/memberships/{active}", desk, """{"autoRenew":true}""");
            set.Status.Should().Be(HttpStatusCode.OK);
            set.Body.GetProperty("autoRenew").GetBoolean().Should().BeTrue();
        }

        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='membership.auto_renew'", ("b", owner.BranchId))).Should().Be(1);
        (await SendAsync(HttpMethod.Patch, $"/memberships/{expired}", desk, """{"autoRenew":true}""")).Detail.Should().Be("Membership is already terminal.");
        (await SendAsync(HttpMethod.Patch, $"/memberships/{expired}", desk, """{"autoRenew":false}""")).Status.Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Patch, $"/memberships/{active}", await Database.SeedSessionAsync(), """{"autoRenew":false}"""))
            .Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Auto_run_renews_due_memberships_once_and_reports_what_it_skipped()
    {
        var owner = await Database.SeedSessionAsync();
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        var (_, archived) = await SeedPlanAsync(owner.BranchId, "Old", active: false);
        async Task<(string Member, string Membership)> DueAsync(string planVersion, int end = 5, bool auto = true)
        {
            var member = await SeedMemberAsync(owner.BranchId);
            return (member, await SeedMembershipAsync(owner.BranchId, member, planVersion, end - 29, end, autoRenew: auto));
        }

        var due = await DueAsync(version);
        var old = await DueAsync(archived, 6);
        var overlapping = await DueAsync(version, 7);
        await SeedMembershipAsync(owner.BranchId, overlapping.Member, version, 10, 39, "scheduled");
        var suspended = await DueAsync(version);
        await SendAsync(HttpMethod.Put, $"/members/{suspended.Member}/suspension", owner, """{"suspended":true,"reason":"x"}""");
        await DueAsync(version, auto: false);
        await DueAsync(version, end: 60);

        var run = await PostAsync("/renewals/auto-run", owner);
        run.Status.Should().Be(HttpStatusCode.OK, run.Body.ToString());
        run.Text("gymDay").Should().Be(Today);
        var renewed = run.Body.GetProperty("renewed").EnumerateArray().Should().ContainSingle().Subject;
        renewed.GetProperty("membershipId").GetString().Should().Be(due.Membership);
        renewed.GetProperty("invoiceNumber").GetString().Should().StartWith("INV-");
        var skipped = run.Body.GetProperty("skipped").EnumerateArray().ToDictionary(s => s.GetProperty("membershipId").GetString()!, s => s.GetProperty("reason").GetString());
        skipped.Should().HaveCount(2);
        skipped[old.Membership].Should().Be("The plan is archived.");
        skipped.Should().ContainKey(overlapping.Membership);

        (await Database.ScalarAsync<string>(
            "SELECT previous_membership_id||'|'||start_date::text||'|'||status FROM forge.memberships WHERE id=@i",
            null, ("i", renewed.GetProperty("newMembershipId").GetString()))).Should().Be($"{due.Membership}|{Day(6)}|scheduled");
        (await PostAsync("/renewals/auto-run", owner)).Body.GetProperty("renewed").GetArrayLength().Should().Be(0);
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='membership.auto_renewed'", ("b", owner.BranchId))).Should().Be(1);
    }
}
