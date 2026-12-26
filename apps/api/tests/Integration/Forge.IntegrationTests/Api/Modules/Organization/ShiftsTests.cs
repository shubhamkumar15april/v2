using System.Net;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules.Organization;

/// <summary>Staff shifts of backoffice.ts served by Forge.Modules.Organization.</summary>
[Collection(ApiCollection.Name)]
public sealed class ShiftsTests(ApiDatabase database) : ApiModuleTest(database)
{
    private static string Shift(string userId, int startHour, int endHour) =>
        $$"""{"userId":"{{userId}}","startsAt":"{{At(Duration.FromHours(startHour))}}","endsAt":"{{At(Duration.FromHours(endHour))}}","note":"Front desk"}""";

    [Fact]
    public async Task Shift_is_planned_listed_and_deleted()
    {
        var owner = await Database.SeedSessionAsync();
        var trainer = await ColleagueAsync(owner, "trainer");
        (await PostAsync("/shifts", owner, Shift(trainer.UserId, 5, 4))).Detail.Should().Be("endsAt must be after startsAt.");
        (await PostAsync("/shifts", owner, Shift(trainer.UserId, 1, 18))).Detail.Should().Be("A shift can last at most 16 hours.");

        var created = await PostAsync("/shifts", owner, Shift(trainer.UserId, 2, 10));
        created.Status.Should().Be(HttpStatusCode.Created);
        created.Location.Should().Be($"/api/v1/shifts/{created.Text("id")}");
        created.Text("userName").Should().Be("Test User");
        created.Text("role").Should().Be("trainer");
        (await PostAsync("/shifts", owner, Shift(trainer.UserId, 9, 12))).Status.Should().Be(HttpStatusCode.Conflict);
        (await PostAsync("/shifts", owner, Shift(owner.UserId, 9, 12))).Status.Should().Be(HttpStatusCode.Created);

        var list = await GetAsync("/shifts", trainer);
        list.Body.GetProperty("items").EnumerateArray().Select(s => s.GetProperty("userId").GetString()).Should().Equal(trainer.UserId, owner.UserId);
        (await GetAsync($"/shifts?from={At(Duration.FromDays(3))}", trainer)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        (await GetAsync($"/shifts?from={At(Duration.Zero)}&to={At(Duration.FromDays(63))}", trainer)).Detail.Should().Be("A shift range can cover at most 62 days.");
        (await GetAsync($"/shifts?from={At(Duration.Zero)}&to={At(Duration.FromDays(-1))}", trainer)).Detail.Should().Be("to must be after from.");

        var deleted = await SendAsync(HttpMethod.Delete, $"/shifts/{created.Text("id")}", owner);
        deleted.Status.Should().Be(HttpStatusCode.NoContent, deleted.Body.ToString());
        (await SendAsync(HttpMethod.Delete, $"/shifts/{created.Text("id")}", owner)).Detail.Should().Be("Shift not found.");
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='shift.deleted'", ("b", owner.BranchId))).Should().Be(1);
    }

    [Fact]
    public async Task Past_shifts_and_other_branches_are_protected()
    {
        var owner = await Database.SeedSessionAsync();
        var other = await Database.SeedSessionAsync();
        (await PostAsync("/shifts", owner, Shift(other.UserId, 1, 2))).Detail.Should().Be("userId must be an active staff member of this branch.");
        var past = await PostAsync("/shifts", owner, Shift(owner.UserId, -5, -2));
        (await SendAsync(HttpMethod.Delete, $"/shifts/{past.Text("id")}", owner)).Detail.Should().Be("A shift that has ended cannot be deleted.");
        var next = await PostAsync("/shifts", owner, Shift(owner.UserId, 1, 2));
        (await SendAsync(HttpMethod.Delete, $"/shifts/{next.Text("id")}", other)).Status.Should().Be(HttpStatusCode.NotFound);
        (await GetAsync("/shifts", other)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
    }
}
