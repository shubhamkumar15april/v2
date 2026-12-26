using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Operations;

/// <summary>complaints.ts served by Forge.Modules.Operations.</summary>
[Collection(ApiCollection.Name)]
public sealed class ComplaintsTests(ApiDatabase database) : ApiModuleTest(database)
{
    private const string Body = """{"category":"facility","subject":"Shower","details":"No hot water"}""";

    private Task<ApiResult> PatchAsync(ApiResult complaint, SeededSession session, string json, long? version = null) =>
        SendAsync(HttpMethod.Patch, $"/complaints/{complaint.Text("id")}", session, json, ifMatch: $"\"{version ?? complaint.Number("version")}\"");

    [Fact]
    public async Task Complaint_moves_to_closed_with_a_resolution_and_only_management_closes_it()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        var member = await SeedMemberAsync(owner.BranchId);
        var created = await PostAsync("/complaints", desk, $$"""{"memberId":"{{member}}","category":"facility","subject":"Shower","details":"No hot water"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        created.Location.Should().Be($"/api/v1/complaints/{created.Text("id")}");
        created.Response.Headers.ETag.Should().BeNull();
        created.Text("status").Should().Be("open");
        created.Text("priority").Should().Be("normal");
        created.Text("memberName").Should().Be("Asha Rao");
        created.Number("version").Should().Be(1);

        (await SendAsync(HttpMethod.Patch, $"/complaints/{created.Text("id")}", desk, "{}")).Status.Should().Be(HttpStatusCode.PreconditionRequired);
        (await PatchAsync(created, desk, """{"status":"resolved"}""")).Detail.Should().Be("resolution is required to resolve or close a complaint.");
        var working = await PatchAsync(created, desk, $$"""{"status":"in_progress","assigneeUserId":"{{desk.UserId}}","priority":"high"}""");
        working.Status.Should().Be(HttpStatusCode.OK, working.Body.ToString());
        working.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        working.Text("assigneeName").Should().Be("Test User");
        (await PatchAsync(created, desk, "{}", 1)).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        var resolved = await PatchAsync(working, desk, """{"status":"resolved","resolution":"Heater replaced"}""");
        resolved.Text("resolvedAt").Should().NotBeNullOrEmpty();
        var refused = await PatchAsync(resolved, desk, """{"status":"closed"}""");
        refused.Status.Should().Be(HttpStatusCode.Forbidden);
        refused.Detail.Should().Be("Only management can close complaints.");
        var closed = await PatchAsync(resolved, owner, """{"status":"closed","assigneeUserId":null}""");
        closed.Text("status").Should().Be("closed");
        closed.Text("resolvedAt").Should().Be(resolved.Text("resolvedAt"));
        closed.Body.GetProperty("assigneeUserId").ValueKind.Should().Be(JsonValueKind.Null);
        (await PatchAsync(closed, owner, """{"status":"in_progress"}""")).Detail.Should().Be("A closed complaint cannot move to in progress.");
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='complaint.updated'", ("b", owner.BranchId))).Should().Be(3);
    }

    [Fact]
    public async Task List_shows_open_complaints_first_and_filters_by_status()
    {
        var owner = await Database.SeedSessionAsync();
        var first = await PostAsync("/complaints", owner, Body);
        await PatchAsync(first, owner, """{"status":"resolved","resolution":"Done"}""");
        var second = await PostAsync("/complaints", owner, Body);
        await PatchAsync(second, owner, """{"status":"in_progress"}""");
        var third = await PostAsync("/complaints", owner, Body);

        (await GetAsync("/complaints", owner)).Body.GetProperty("items").EnumerateArray().Select(c => c.GetProperty("id").GetString())
            .Should().Equal(third.Text("id"), second.Text("id"), first.Text("id"));
        (await GetAsync("/complaints?status=resolved", owner)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        (await GetAsync("/complaints?limit=2", owner)).Body.GetProperty("items").GetArrayLength().Should().Be(2);
        (await GetAsync("/complaints?status=lost", owner)).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task Other_branches_cannot_see_assign_or_update_a_complaint()
    {
        var owner = await Database.SeedSessionAsync();
        var other = await Database.SeedSessionAsync();
        var complaint = await PostAsync("/complaints", owner, Body);
        (await GetAsync("/complaints", other)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        var update = await PatchAsync(complaint, other, """{"status":"in_progress"}""");
        update.Status.Should().Be(HttpStatusCode.NotFound);
        update.Detail.Should().Be("Complaint not found.");
        (await PatchAsync(complaint, owner, $$"""{"assigneeUserId":"{{other.UserId}}"}""")).Detail
            .Should().Be("assigneeUserId must be an active staff member of this branch.");
        var foreignMember = await SeedMemberAsync(other.BranchId);
        (await PostAsync("/complaints", owner, $$"""{"memberId":"{{foreignMember}}","category":"other","subject":"s","details":"d"}""")).Status
            .Should().Be(HttpStatusCode.NotFound);
    }
}
