using NodaTime;

namespace Forge.Infrastructure.Time;

/// <summary>
/// The system clock truncated to whole milliseconds, the precision of JavaScript's <c>new Date()</c>. Timestamps written
/// by .NET then compare and page exactly like BFF-written ones: keyset cursors carry millisecond ISO strings, so a
/// microsecond remainder would make rows inside the cursor's millisecond fall between pages.
/// </summary>
public sealed class MillisecondClock(IClock inner) : IClock
{
    public static MillisecondClock System { get; } = new(SystemClock.Instance);

    public Instant GetCurrentInstant() => Instant.FromUnixTimeMilliseconds(inner.GetCurrentInstant().ToUnixTimeMilliseconds());
}
