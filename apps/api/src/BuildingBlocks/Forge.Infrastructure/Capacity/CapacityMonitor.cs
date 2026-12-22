using Forge.Infrastructure.Observability;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Forge.Infrastructure.Capacity;

/// <summary>
/// Holds the latest capacity state. <see cref="Current"/> re-applies the options on every read, so a manual
/// <c>Forge:Capacity:WriteLock</c> takes effect on the next request. The read-only check also reads
/// <c>pg_db_role_setting</c>, so <c>forge-tools db lock</c> is seen on the next sample even by pooled connections.
/// </summary>
public sealed partial class CapacityMonitor(IOptionsMonitor<ForgeOptions> options, ForgeDataSources dataSources, ILogger<CapacityMonitor> logger)
{
    private const string SampleSql = """
        SELECT pg_database_size(current_database()),
               (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()),
               current_setting('max_connections')::int,
               current_setting('default_transaction_read_only') = 'on'
                 OR EXISTS (SELECT 1 FROM pg_db_role_setting s
                            WHERE s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
                              AND s.setrole IN (0, (SELECT oid FROM pg_roles WHERE rolname = current_user))
                              AND 'default_transaction_read_only=on' = ANY (s.setconfig))
        """;

    private CapacitySample? _sample;
    private CapacityStatus _status = CapacityStatus.Unknown;

    public CapacityStatus Current
    {
        get
        {
            var status = CapacityEvaluator.Evaluate(Volatile.Read(ref _sample), options.CurrentValue.Capacity, Volatile.Read(ref _status));
            ForgeTelemetry.RecordCapacity((int)status.Level, status.DatabaseSizeRatio, status.ConnectionRatio);
            return status;
        }
    }

    /// <summary>Takes one sample. A failed sample keeps the previous one (an outage is not a capacity signal).</summary>
    public async Task RefreshAsync(CancellationToken cancellationToken)
    {
        try
        {
            Volatile.Write(ref _sample, await SampleAsync(cancellationToken).ConfigureAwait(false));
        }
        catch (NpgsqlException ex) when (ex is not PostgresException { SqlState: not "57P01" })
        {
            // A lock or unlock ends application connections (57P01); drop the dead ones and sample once more.
            dataSources.Runtime.Clear();
            try
            {
                Volatile.Write(ref _sample, await SampleAsync(cancellationToken).ConfigureAwait(false));
            }
#pragma warning disable CA1031 // A failed sample must never fail the request pipeline or stop the sampler.
            catch (Exception retry) when (retry is not OperationCanceledException)
#pragma warning restore CA1031
            {
                LogSampleFailed(logger, retry.GetType().Name);
            }
        }
#pragma warning disable CA1031 // A failed sample must never fail the request pipeline or stop the sampler.
        catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
        {
            LogSampleFailed(logger, ex.GetType().Name);
        }

        var previous = Volatile.Read(ref _status);
        var next = CapacityEvaluator.Evaluate(Volatile.Read(ref _sample), options.CurrentValue.Capacity, previous);
        Volatile.Write(ref _status, next);
        ForgeTelemetry.RecordCapacity((int)next.Level, next.DatabaseSizeRatio, next.ConnectionRatio);
        if (next.Level != previous.Level || next.Reason != previous.Reason)
        {
            switch (next.Level)
            {
                case CapacityLevel.Locked:
                    LogLocked(logger, next.Reason, next.DatabaseSizeRatio * 100, next.ConnectionRatio * 100);
                    break;
                case CapacityLevel.Warning:
                    LogWarning(logger, next.Reason, next.DatabaseSizeRatio * 100, next.ConnectionRatio * 100);
                    break;
                default:
                    LogRecovered(logger, next.DatabaseSizeRatio * 100, next.ConnectionRatio * 100);
                    break;
            }
        }
    }

    private async Task<CapacitySample?> SampleAsync(CancellationToken cancellationToken)
    {
        await using var command = dataSources.Runtime.CreateCommand(SampleSql);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        return await reader.ReadAsync(cancellationToken).ConfigureAwait(false)
            ? new CapacitySample(reader.GetInt64(0), reader.GetInt32(1), reader.GetInt32(2), reader.GetBoolean(3))
            : Volatile.Read(ref _sample);
    }

    [LoggerMessage(EventId = 7001, Level = LogLevel.Critical, Message = "Forge capacity LOCKED ({Reason}): writes are paused. Database {SizePercent:0.0}% of limit, connections {ConnectionPercent:0.0}%.")]
    private static partial void LogLocked(ILogger logger, string? reason, double sizePercent, double connectionPercent);

    [LoggerMessage(EventId = 7002, Level = LogLevel.Warning, Message = "Forge capacity warning ({Reason}): database {SizePercent:0.0}% of limit, connections {ConnectionPercent:0.0}%.")]
    private static partial void LogWarning(ILogger logger, string? reason, double sizePercent, double connectionPercent);

    [LoggerMessage(EventId = 7003, Level = LogLevel.Information, Message = "Forge capacity back to normal: database {SizePercent:0.0}% of limit, connections {ConnectionPercent:0.0}%.")]
    private static partial void LogRecovered(ILogger logger, double sizePercent, double connectionPercent);

    [LoggerMessage(EventId = 7004, Level = LogLevel.Warning, Message = "Forge capacity sample failed ({Error}); keeping the previous state.")]
    private static partial void LogSampleFailed(ILogger logger, string error);
}

/// <summary>Samples the database every <c>Forge:Capacity:CheckIntervalSeconds</c>.</summary>
public sealed class CapacityMonitorService(CapacityMonitor monitor, IOptionsMonitor<ForgeOptions> options) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await monitor.RefreshAsync(stoppingToken).ConfigureAwait(false);
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(options.CurrentValue.Capacity.CheckIntervalSeconds, 5, 3600)), stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }
}
