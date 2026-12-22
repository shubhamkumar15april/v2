using System.Globalization;
using System.Text.RegularExpressions;
using NodaTime;
using NodaTime.Text;

namespace Forge.SharedKernel.Common;

/// <summary>
/// Branch-local calendar helpers. Behavior-exact port of <c>apps/web/src/server/domain/dates.ts</c>.
/// Dates are exchanged as <c>yyyy-MM-dd</c> strings ("gym days"), exactly like the TypeScript implementation.
/// </summary>
public static partial class GymCalendar
{
    private static readonly LocalDatePattern DatePattern = LocalDatePattern.Iso;

    /// <summary>The branch-local calendar date for <paramref name="instant"/> (<c>gymDay()</c>).</summary>
    public static string GymDay(string zone, Instant instant) =>
        DatePattern.Format(instant.InZone(Zone(zone)).Date);

    /// <summary>Adds whole days to a <c>yyyy-MM-dd</c> date (<c>addDays()</c>).</summary>
    public static string AddDays(string date, int days) =>
        DatePattern.Format(ParseDate(date).PlusDays(days));

    /// <summary>Formats an instant as <c>yyyy-MM-dd HH:mm:ss</c> in the branch zone (<c>formatBranchLocalDateTime()</c>).</summary>
    public static string FormatBranchLocalDateTime(string zone, Instant instant) =>
        WallParts(Zone(zone), instant).Formatted;

    /// <summary>
    /// Converts a branch wall-clock date and time to UTC (<c>branchLocalToUtc()</c>).
    /// The iterative algorithm is ported literally so DST gap/overlap resolution matches the TypeScript BFF.
    /// </summary>
    public static Instant BranchLocalToUtc(string zone, string date, string time = "00:00:00")
    {
        var tz = Zone(zone);
        var dateParts = date.Split('-');
        var timeParts = time.Split(':');
        var target = Instant.FromUtc(
            int.Parse(dateParts[0], CultureInfo.InvariantCulture),
            int.Parse(dateParts[1], CultureInfo.InvariantCulture),
            int.Parse(dateParts[2], CultureInfo.InvariantCulture),
            TimePart(timeParts, 0),
            TimePart(timeParts, 1),
            TimePart(timeParts, 2));

        var guess = target;
        for (var i = 0; i < 3; i += 1)
        {
            var shown = WallParts(tz, guess);
            var shownAsUtc = Instant.FromUtc(shown.Year, shown.Month, shown.Day, shown.Hour, shown.Minute, shown.Second);
            var diff = target - shownAsUtc;
            if (diff == Duration.Zero)
            {
                break;
            }

            guess += diff;
        }

        return guess;
    }

    /// <summary>
    /// Parses TimeWatch iDMS punch times (<c>yyyy-MM-ddTHH:mm[:ss]</c> or with a space) in device-local time
    /// (<c>parseDeviceLocalPunchAt()</c>). Explicit offsets are honoured. Returns null when unparseable.
    /// </summary>
    public static Instant? ParseDeviceLocalPunchAt(string zone, string rawPunchTime)
    {
        var trimmed = rawPunchTime.Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }

        if (ExplicitOffset().IsMatch(trimmed))
        {
            return DateTimeOffset.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var explicitValue)
                ? Instant.FromDateTimeOffset(explicitValue)
                : null;
        }

        var match = LocalPunch().Match(trimmed);
        if (!match.Success)
        {
            // Matches JavaScript Date parsing of other ISO-like strings on a UTC host.
            return DateTimeOffset.TryParse(
                trimmed,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out var fallback)
                ? Instant.FromDateTimeOffset(fallback)
                : null;
        }

        var timeValue = match.Groups[2].Value;
        var timeWithSeconds = timeValue.Length == 5 ? $"{timeValue}:00" : timeValue;
        return BranchLocalToUtc(zone, match.Groups[1].Value, timeWithSeconds);
    }

    /// <summary>Resolves an IANA zone identifier from the TZDB provider.</summary>
    public static DateTimeZone Zone(string zone) =>
        DateTimeZoneProviders.Tzdb.GetZoneOrNull(zone)
        ?? throw new ArgumentException($"Unknown time zone '{zone}'.", nameof(zone));

    /// <summary>Parses a strict <c>yyyy-MM-dd</c> date.</summary>
    public static LocalDate ParseDate(string date)
    {
        var result = DatePattern.Parse(date);
        return result.Success ? result.Value : throw new FormatException($"Invalid date '{date}'.");
    }

    private static int TimePart(string[] parts, int index) =>
        index < parts.Length && int.TryParse(parts[index], NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
            ? value
            : 0;

    private static WallClock WallParts(DateTimeZone zone, Instant instant)
    {
        var local = instant.InZone(zone).LocalDateTime;
        return new WallClock(local.Year, local.Month, local.Day, local.Hour, local.Minute, local.Second);
    }

    private readonly record struct WallClock(int Year, int Month, int Day, int Hour, int Minute, int Second)
    {
        public string Formatted => string.Create(
            CultureInfo.InvariantCulture,
            $"{Year:D4}-{Month:D2}-{Day:D2} {Hour:D2}:{Minute:D2}:{Second:D2}");
    }

    [GeneratedRegex("(Z|[+-]\\d{2}:?\\d{2})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ExplicitOffset();

    [GeneratedRegex("^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}(?::\\d{2})?)", RegexOptions.CultureInvariant)]
    private static partial Regex LocalPunch();
}
