using Forge.Infrastructure.Options;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Pooled data sources per database role. Pool sizing and timeouts mirror platform/postgres.ts
/// (max 6 behind a session pooler on :5432 otherwise 15; idle 10 s; connect 8 s; query timeout 15 s). The API's
/// connections may use the transaction pooler; the jobs hold session advisory locks, so theirs may not.
/// The API borrows a connection per statement or transaction (<see cref="ForgeSession"/>), not per request.
/// </summary>
public sealed class ForgeDataSources : IAsyncDisposable
{
    private readonly Lazy<NpgsqlDataSource> _runtime;
    private readonly Lazy<NpgsqlDataSource?> _importer;
    private readonly Lazy<NpgsqlDataSource> _jobs;

    public ForgeDataSources(IOptions<ForgeOptions> options)
    {
        ArgumentNullException.ThrowIfNull(options);
        var db = options.Value.Database;
        _runtime = new Lazy<NpgsqlDataSource>(() => Build(db.Runtime, db, "forge-api"));
        _importer = new Lazy<NpgsqlDataSource?>(() => string.IsNullOrWhiteSpace(db.Importer) ? null : Build(db.Importer, db, "forge-importer"));
        _jobs = new Lazy<NpgsqlDataSource>(() =>
        {
            var jobs = string.IsNullOrWhiteSpace(db.Jobs) ? db.Runtime : db.Jobs;
            _ = PostgresConnectionString.ParseSession(jobs, "Forge:Database:Jobs");
            return Build(jobs, db, "forge-worker", session: true);
        });
    }

    /// <summary><c>forge_runtime</c> (API requests).</summary>
    public NpgsqlDataSource Runtime => _runtime.Value;

    /// <summary><c>forge_importer</c> (CSV preview); throws when not configured.</summary>
    public NpgsqlDataSource Importer => _importer.Value
        ?? throw new InvalidOperationException("The importer database connection (Forge:Database:Importer) is not configured.");

    /// <summary><c>forge_jobs</c> (Hangfire jobs).</summary>
    public NpgsqlDataSource Jobs => _jobs.Value;

    /// <summary>A pool for one role. <paramref name="session"/>: its users keep session state, such as advisory locks.</summary>
    public static NpgsqlDataSource Build(string connection, DatabaseOptions db, string applicationName, bool session = false)
    {
        ArgumentNullException.ThrowIfNull(db);
        var builder = PostgresConnectionString.Parse(connection);
        // Supabase session pooler (:5432) has tight upstream client slots (platform/postgres.ts defaultPoolMax).
        builder.MaxPoolSize = db.PoolMax ?? (builder.Port == 5432 ? 6 : 15);
        builder.ConnectionIdleLifetime = 10;
        if (!session)
        {
            // Npgsql's DISCARD ALL would run before every borrowed statement, and behind the transaction pooler it would
            // reset whichever server connection comes next. The API leaves nothing to reset: every SET is SET LOCAL and
            // every advisory lock belongs to a transaction. Npgsql still rolls back a transaction left open.
            builder.NoResetOnClose = true;
        }

        if (builder.Timeout == new NpgsqlConnectionStringBuilder().Timeout)
        {
            builder.Timeout = 8;
        }

        builder.CommandTimeout = (int)Math.Ceiling(db.QueryTimeoutMs / 1000d);
        builder.ApplicationName ??= applicationName;
        var source = new NpgsqlDataSourceBuilder(builder.ConnectionString);
        source.UseNodaTime();
        return source.Build();
    }

    public async ValueTask DisposeAsync()
    {
        if (_runtime.IsValueCreated)
        {
            await _runtime.Value.DisposeAsync().ConfigureAwait(false);
        }

        if (_importer.IsValueCreated && _importer.Value is { } importer)
        {
            await importer.DisposeAsync().ConfigureAwait(false);
        }

        if (_jobs.IsValueCreated)
        {
            await _jobs.Value.DisposeAsync().ConfigureAwait(false);
        }
    }
}
