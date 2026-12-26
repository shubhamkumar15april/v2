using System.Net;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>WF-15: an Owner moves a member and the rest of their plan to another branch (member-transfer.ts).</summary>
[Collection(ApiCollection.Name)]
public sealed class MemberTransferTests(ApiDatabase database) : ApiModuleTest(database)
{
    private Task<ApiResult> MoveAsync(SeededSession session, string member, string branch) =>
        PostAsync($"/members/{member}/transfer", session, $$"""{"branchId":"{{branch}}","reason":"Moved house"}""", NewId("key"));

    private async Task<string> SeedReadyMemberAsync(string branchId)
    {
        var member = await SeedMemberAsync(branchId, "Meera", email: "meera@example.com");
        await Database.ExecuteAsync("UPDATE forge.members SET allow_duplicate_phone=false WHERE id=@m", ("m", member));
        return member;
    }

    [Fact]
    public async Task The_member_arrives_with_the_days_left_and_the_old_record_keeps_its_history()
    {
        var owner = await Database.SeedSessionAsync();
        var north = await Database.SeedBranchAsync("North", isDefault: false);
        var member = await SeedReadyMemberAsync(owner.BranchId);
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        var (_, northVersion) = await SeedPlanAsync(north, "monthly");
        var old = await SeedMembershipAsync(owner.BranchId, member, version, -5, 20);
        var portal = await ColleagueAsync(owner, "member");
        await Database.ExecuteAsync("UPDATE forge.users SET member_id=@m WHERE id=@u", ("m", member), ("u", portal.UserId));
        await Database.ExecuteAsync("UPDATE forge.members SET details='{\"address\":\"12 MG Road\"}' WHERE id=@m", ("m", member));

        var moved = await MoveAsync(owner, member, north);

        moved.Status.Should().Be(HttpStatusCode.Created, moved.Body.ToString());
        moved.Text("branchName").Should().Be("North");
        var arrived = moved.Text("memberId");
        var plan = moved.Body.GetProperty("memberships")[0];
        plan.GetProperty("startDate").GetString().Should().Be(Today);
        plan.GetProperty("endDate").GetString().Should().Be(Day(20), "the paid days are kept, not restarted");
        (await Database.ScalarAsync<string>(
            "SELECT branch_id || '|' || plan_version_id || '|' || price_minor || '|' || status FROM forge.memberships WHERE member_id=@m", null, ("m", arrived)))
            .Should().Be($"{north}|{northVersion}|0|active");
        (await CountAsync("forge.invoices WHERE member_id=@m", ("m", arrived))).Should().Be(0);
        (await Database.ScalarAsync<string>("SELECT details->>'address' FROM forge.members WHERE id=@m", null, ("m", arrived))).Should().Be("12 MG Road");
        (await Database.ScalarAsync<string>("SELECT status FROM forge.memberships WHERE id=@m", null, ("m", old))).Should().Be("cancelled");
        (await Database.ScalarAsync<string>("SELECT status FROM forge.members WHERE id=@m", null, ("m", member))).Should().Be("inactive");
        (await Database.ScalarAsync<string>("SELECT member_id FROM forge.users WHERE id=@u", null, ("u", portal.UserId))).Should().Be(arrived);
        (await Database.ScalarAsync<string>("SELECT string_agg(branch_id,',') FROM forge.user_branches WHERE user_id=@u", null, ("u", portal.UserId))).Should().Be(north);
        (await CountAsync("forge.sessions WHERE user_id=@u AND revoked_at IS NULL", ("u", portal.UserId))).Should().Be(0);
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='member.transferred_out' AND entity_id=@m", ("b", owner.BranchId), ("m", member))).Should().Be(1);
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='member.transferred_in' AND entity_id=@m", ("b", north), ("m", arrived))).Should().Be(1);
    }

    [Fact]
    public async Task Someone_who_comes_back_gets_their_old_record_and_code()
    {
        var owner = await Database.SeedSessionAsync();
        var north = await Database.SeedSessionAsync();
        var member = await SeedReadyMemberAsync(owner.BranchId);
        var code = await Database.ScalarAsync<string>("SELECT member_code FROM forge.members WHERE id=@m", null, ("m", member));
        var there = (await MoveAsync(owner, member, north.BranchId)).Text("memberId");

        var back = await MoveAsync(north, there, owner.BranchId);

        back.Text("memberId").Should().Be(member);
        back.Text("memberCode").Should().Be(code);
        (await Database.ScalarAsync<string>("SELECT status FROM forge.members WHERE id=@m", null, ("m", member))).Should().Be("active");
    }

    [Fact]
    public async Task Open_business_or_an_unready_branch_stops_the_move_and_changes_nothing()
    {
        var owner = await Database.SeedSessionAsync();
        var manager = await ColleagueAsync(owner, "manager");
        var north = await Database.SeedBranchAsync("North", isDefault: false);
        var member = await SeedReadyMemberAsync(owner.BranchId);
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        var membership = await SeedMembershipAsync(owner.BranchId, member, version, -5, 20);

        (await MoveAsync(manager, member, north)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await MoveAsync(owner, member, owner.BranchId)).Detail.Should().Be("Choose a different branch.");
        (await MoveAsync(owner, member, "br_nowhere")).Detail.Should().Be("The branch to move to was not found.");
        var noPlan = await MoveAsync(owner, member, north);
        noPlan.Code.Should().Be("transfer-not-allowed");
        noPlan.Detail.Should().Be("North has no active plan named \"Monthly\". Add it there first.");

        await SeedPlanAsync(north);
        var invoice = await SeedInvoiceAsync(owner.BranchId, member, Today, 1000);
        (await MoveAsync(owner, member, north)).Detail.Should().Be("Settle the member's unpaid invoices before moving them.");
        await Database.ExecuteAsync("UPDATE forge.invoices SET status='void' WHERE id=@i", ("i", invoice));

        var suspend = await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":true,"reason":"Rude"}""");
        suspend.Status.Should().Be(HttpStatusCode.OK, suspend.Body.ToString());
        (await MoveAsync(owner, member, north)).Detail.Should().Be("Lift the member's suspension before moving them.");
        await SendAsync(HttpMethod.Put, $"/members/{member}/suspension", owner, """{"suspended":false}""");

        await SendAsync(
            HttpMethod.Patch, $"/memberships/{membership}", owner,
            $$$"""{"freeze":{"startDate":"{{{Day(3)}}}","plannedResumeDate":"{{{Day(8)}}}","reason":"Travel"}}""");
        (await MoveAsync(owner, member, north)).Detail.Should().Be("End or call off the member's freeze before moving them.");
        await SendAsync(HttpMethod.Patch, $"/memberships/{membership}", owner, """{"freeze":null}""");

        await Database.ExecuteAsync("INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'closure','{\"closedAt\":\"2026-12-01T00:00:00Z\"}'::jsonb,1,@u,now())", ("b", north), ("u", owner.UserId));
        var closed = await MoveAsync(owner, member, north);
        closed.Code.Should().Be("branch-closed");
        closed.Detail.Should().Be("North is closed and takes no new members.");

        (await CountAsync("forge.members WHERE branch_id=@b", ("b", north))).Should().Be(0);
        (await Database.ScalarAsync<string>("SELECT status FROM forge.memberships WHERE id=@m", null, ("m", membership))).Should().Be("active");
    }
}
