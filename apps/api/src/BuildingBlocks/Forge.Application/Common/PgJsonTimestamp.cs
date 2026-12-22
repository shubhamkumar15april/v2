using System.Globalization;
using NodaTime;

namespace Forge.Application.Common;

/// <summary>
/// A <c>timestamptz</c> as PostgreSQL renders it inside <c>json</c>/<c>jsonb</c> (<c>jsonb_agg</c>, <c>to_json</c>) in a
/// UTC session: <c>2026-12-15T11:20:33.739+00:00</c>, fraction trimmed and omitted when zero. BFF reads that aggregate
/// rows in SQL return this text, unlike plain columns, which <c>pg</c> turns into <c>Date</c> (see <see cref="JsTimestamp"/>).
/// </summary>
public static class PgJsonTimestamp
{
    public static string Format(Instant instant)
    {
        var utc = instant.InUtc();
        var text = utc.ToString("uuuu'-'MM'-'dd'T'HH':'mm':'ss", CultureInfo.InvariantCulture);
        var micros = utc.TickOfSecond / 10;
        if (micros != 0)
        {
            text += "." + micros.ToString("D6", CultureInfo.InvariantCulture).TrimEnd('0');
        }

        return text + "+00:00";
    }

    public static string? Format(Instant? instant) => instant is { } value ? Format(value) : null;
}
