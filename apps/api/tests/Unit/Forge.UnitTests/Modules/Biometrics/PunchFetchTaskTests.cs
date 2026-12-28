using Forge.Modules.Biometrics.Application;
using NodaTime.Text;

namespace Forge.UnitTests.Modules.Biometrics;

/// <summary>Which days a run asks the door gateway for: the same rule as fetchesYesterday() in scheduled-jobs.ts.</summary>
public sealed class PunchFetchTaskTests
{
    [Theory]
    [InlineData("2026-12-24T09:30:00Z", "2026-12-24")]
    [InlineData("2026-12-24T09:05:10Z", "2026-12-23,2026-12-24")]
    [InlineData("2026-12-24T09:09:59Z", "2026-12-23,2026-12-24")]
    [InlineData("2026-12-24T09:10:00Z", "2026-12-24")]
    [InlineData("2026-12-24T18:35:00Z", "2026-12-24,2026-12-25")]
    [InlineData("2026-12-24T19:25:00Z", "2026-12-24,2026-12-25")]
    [InlineData("2026-12-24T19:30:00Z", "2026-12-25")]
    public void Yesterday_is_fetched_once_an_hour_and_all_through_the_first_hour_of_the_gyms_day(string now, string days) =>
        string.Join(',', PunchFetchTask.DaysToFetch("Asia/Kolkata", InstantPattern.ExtendedIso.Parse(now).Value)).Should().Be(days);
}
