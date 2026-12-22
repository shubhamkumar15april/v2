using Forge.Modules.Memberships.Domain;
using NodaTime;

namespace Forge.UnitTests.Modules.Memberships;

public sealed class MemberAccessTests
{
    private static readonly LocalDate Day = new(2026, 12, 15);

    private static MembershipPeriod P(string status, int start, int end) => new(status, Day.PlusDays(start), Day.PlusDays(end));

    [Theory]
    [InlineData("active", "active", -5, 5, "active")]
    [InlineData("active", "active", 0, 0, "active")]
    [InlineData("active", "active", 1, 5, "expired")]
    [InlineData("active", "frozen", -5, 5, "frozen")]
    [InlineData("active", "scheduled", 1, 5, "scheduled")]
    [InlineData("active", "scheduled", -1, 5, "expired")]
    [InlineData("active", "cancelled", -5, 5, "expired")]
    [InlineData("anonymized", "active", -5, 5, "anonymized")]
    public void Single_membership(string memberStatus, string status, int start, int end, string expected) =>
        MemberAccess.Status(memberStatus, [P(status, start, end)], Day).Should().Be(expected);

    [Theory]
    [InlineData(-3, 3, "active")]
    [InlineData(-4, 3, "expired")]
    [InlineData(-1, 0, "expired")]
    public void Grace_days_extend_access_after_the_end_date(int end, int graceDays, string expected) =>
        MemberAccess.Status("active", [P("active", -30, end)], Day, graceDays).Should().Be(expected);

    [Fact]
    public void No_memberships_is_none_and_active_beats_frozen()
    {
        MemberAccess.Status("active", [], Day).Should().Be("none");
        MemberAccess.Status("active", [P("frozen", -9, 9), P("active", -1, 1)], Day).Should().Be("active");
    }
}
