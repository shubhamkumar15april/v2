using Forge.Infrastructure.Options;

namespace Forge.Infrastructure.Capacity;

/// <summary>How close Forge is to a limit. <see cref="Locked"/> pauses writes; reads always continue.</summary>
public enum CapacityLevel
{
    Normal = 0,
    Warning = 1,
    Locked = 2,
}

/// <summary>One sample of the database: size, connections in use and whether the session is read-only.</summary>
public sealed record CapacitySample(long DatabaseBytes, int Connections, int MaxConnections, bool DatabaseReadOnly);

/// <summary>The evaluated state. <see cref="Reason"/> is a short code safe to show any signed-in user.</summary>
public sealed record CapacityStatus(CapacityLevel Level, string? Reason, double DatabaseSizeRatio, double ConnectionRatio)
{
    public static readonly CapacityStatus Unknown = new(CapacityLevel.Normal, null, 0, 0);

    public const string ReasonManual = "maintenance";
    public const string ReasonDatabaseReadOnly = "database-read-only";
    public const string ReasonDatabaseSize = "database-size";
    public const string ReasonConnections = "connections";

    /// <summary>Header value: <c>warning; reason=database-size</c> or <c>locked; reason=maintenance</c>; null when normal.</summary>
    public string? HeaderValue => Level == CapacityLevel.Normal
        ? null
        : $"{(Level == CapacityLevel.Locked ? "locked" : "warning")}; reason={Reason}";

    /// <summary>What a paused write tells the user.</summary>
    public string PausedDetail => Reason switch
    {
        ReasonManual => "Forge is in read-only mode for maintenance. Your data is safe; changes are paused until it ends.",
        ReasonDatabaseReadOnly => "The database is locked read-only. Your data is safe; changes are paused until an operator unlocks it.",
        _ => "Database storage is nearly full, so Forge is in read-only mode to protect your data. Ask the owner to free space or raise the limit.",
    };
}

/// <summary>Pure threshold rules, so they are unit-tested without a database.</summary>
public static class CapacityEvaluator
{
    /// <summary>Points below <see cref="CapacityOptions.LockPercent"/> the size must fall before an automatic lock lifts.</summary>
    public const int ReleaseMargin = 2;

    public static CapacityStatus Evaluate(CapacitySample? sample, CapacityOptions options, CapacityStatus? previous = null)
    {
        ArgumentNullException.ThrowIfNull(options);
        var sizeRatio = sample is not null && options.DatabaseSizeLimitMb > 0
            ? sample.DatabaseBytes / (options.DatabaseSizeLimitMb * 1024d * 1024d)
            : 0;
        var connectionRatio = sample is { MaxConnections: > 0 } ? (double)sample.Connections / sample.MaxConnections : 0;

        if (options.WriteLock)
        {
            return new(CapacityLevel.Locked, CapacityStatus.ReasonManual, sizeRatio, connectionRatio);
        }

        if (sample?.DatabaseReadOnly == true)
        {
            return new(CapacityLevel.Locked, CapacityStatus.ReasonDatabaseReadOnly, sizeRatio, connectionRatio);
        }

        // Hysteresis: once locked for size, stay locked until usage drops a little below the lock line.
        var wasSizeLocked = previous is { Level: CapacityLevel.Locked, Reason: CapacityStatus.ReasonDatabaseSize };
        var lockLine = (options.LockPercent - (wasSizeLocked ? ReleaseMargin : 0)) / 100d;
        if (options.DatabaseSizeLimitMb > 0 && sizeRatio >= lockLine)
        {
            return new(CapacityLevel.Locked, CapacityStatus.ReasonDatabaseSize, sizeRatio, connectionRatio);
        }

        var warnLine = options.WarnPercent / 100d;
        if (options.DatabaseSizeLimitMb > 0 && sizeRatio >= warnLine)
        {
            return new(CapacityLevel.Warning, CapacityStatus.ReasonDatabaseSize, sizeRatio, connectionRatio);
        }

        return connectionRatio >= warnLine
            ? new(CapacityLevel.Warning, CapacityStatus.ReasonConnections, sizeRatio, connectionRatio)
            : new(CapacityLevel.Normal, null, sizeRatio, connectionRatio);
    }
}
