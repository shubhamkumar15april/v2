using System.Globalization;
using Forge.SharedKernel.Common;
using NodaTime;
using NodaTime.Text;

namespace Forge.UnitTests.SharedKernel;

/// <summary>GymCalendar must reproduce domain/dates.ts exactly, including DST gaps and overlaps.</summary>
public sealed class GymCalendarParityTests
{
    private static Instant ParseInstant(string value) => InstantPattern.ExtendedIso.Parse(value).GetValueOrThrow();

    private static string Iso(Instant instant) =>
        instant.ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    [Fact]
    public void GymDay_matches_typescript_for_every_zone_and_instant()
    {
        foreach (var vector in ParityVectors.Get("dates.gymDay").EnumerateArray())
        {
            var zone = vector.GetProperty("zone").GetString()!;
            var at = vector.GetProperty("at").GetString()!;
            GymCalendar.GymDay(zone, ParseInstant(at)).Should().Be(vector.GetProperty("day").GetString(), $"{zone} at {at}");
        }
    }

    [Fact]
    public void FormatBranchLocalDateTime_matches_typescript()
    {
        foreach (var vector in ParityVectors.Get("dates.formatLocal").EnumerateArray())
        {
            var zone = vector.GetProperty("zone").GetString()!;
            var at = vector.GetProperty("at").GetString()!;
            GymCalendar.FormatBranchLocalDateTime(zone, ParseInstant(at)).Should().Be(vector.GetProperty("text").GetString(), $"{zone} at {at}");
        }
    }

    [Fact]
    public void BranchLocalToUtc_matches_typescript_including_dst_transitions()
    {
        foreach (var vector in ParityVectors.Get("dates.localToUtc").EnumerateArray())
        {
            var zone = vector.GetProperty("zone").GetString()!;
            var date = vector.GetProperty("date").GetString()!;
            var time = vector.GetProperty("time").GetString()!;
            Iso(GymCalendar.BranchLocalToUtc(zone, date, time)).Should().Be(vector.GetProperty("utc").GetString(), $"{zone} {date} {time}");
        }
    }

    [Fact]
    public void AddDays_matches_typescript()
    {
        foreach (var vector in ParityVectors.Get("dates.addDays").EnumerateArray())
        {
            GymCalendar.AddDays(vector.GetProperty("date").GetString()!, vector.GetProperty("days").GetInt32())
                .Should().Be(vector.GetProperty("result").GetString());
        }
    }

    [Fact]
    public void ParseDeviceLocalPunchAt_matches_typescript()
    {
        foreach (var vector in ParityVectors.Get("dates.punches").EnumerateArray())
        {
            var zone = vector.GetProperty("zone").GetString()!;
            var raw = vector.GetProperty("raw").GetString()!;
            var expected = vector.GetProperty("utc").ValueKind == System.Text.Json.JsonValueKind.Null ? null : vector.GetProperty("utc").GetString();
            var actual = GymCalendar.ParseDeviceLocalPunchAt(zone, raw);
            (actual is null ? null : Iso(actual.Value)).Should().Be(expected, $"{zone} '{raw}'");
        }
    }

    [Fact]
    public void Unknown_zone_is_rejected()
    {
        var act = () => GymCalendar.Zone("Mars/Olympus_Mons");
        act.Should().Throw<ArgumentException>();
    }
}
