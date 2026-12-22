using System.Globalization;
using NodaTime;

namespace Forge.Application.Common;

/// <summary>
/// Timestamps as the BFF serializes them: <c>pg</c> returns <c>timestamptz</c> as a JavaScript <c>Date</c>, which
/// <c>JSON.stringify</c> writes with <c>toISOString()</c> (UTC, millisecond precision, <c>Z</c>).
/// </summary>
public static class JsTimestamp
{
    public static string Format(Instant instant) =>
        instant.ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    public static string? Format(Instant? instant) => instant is { } value ? Format(value) : null;

    /// <summary>Parses the normalized form returned by <see cref="Input.Instant"/>.</summary>
    public static Instant Parse(string value) =>
        Instant.FromDateTimeOffset(DateTimeOffset.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal));
}
