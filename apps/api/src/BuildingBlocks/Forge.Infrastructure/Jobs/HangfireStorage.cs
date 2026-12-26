using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Hangfire;
using Hangfire.PostgreSql;

namespace Forge.Infrastructure.Jobs;

/// <summary>Shared Hangfire storage configuration (schema <c>hangfire</c>, role <c>forge_jobs</c>).</summary>
public static class HangfireStorage
{
    public const string Schema = "hangfire";

    /// <param name="configuration">Hangfire configuration.</param>
    /// <param name="database">Forge database options.</param>
    /// <param name="prepareSchema">True only in Forge.Worker, which owns the <c>hangfire</c> schema objects.</param>
    public static IGlobalConfiguration UseForgeStorage(this IGlobalConfiguration configuration, DatabaseOptions database, bool prepareSchema)
    {
        ArgumentNullException.ThrowIfNull(database);
        var connection = PostgresConnectionString.ParseSession(string.IsNullOrWhiteSpace(database.Jobs) ? database.Runtime : database.Jobs, "Forge:Database:Jobs");
        return configuration
            .SetDataCompatibilityLevel(CompatibilityLevel.Version_180)
            .UseSimpleAssemblyNameTypeSerializer()
            .UseRecommendedSerializerSettings()
            .UsePostgreSqlStorage(
                options => options.UseNpgsqlConnection(connection.ConnectionString),
                new PostgreSqlStorageOptions
                {
                    SchemaName = Schema,
                    PrepareSchemaIfNecessary = prepareSchema,
                    QueuePollInterval = TimeSpan.FromSeconds(5),
                    InvisibilityTimeout = TimeSpan.FromMinutes(30),
                    DistributedLockTimeout = TimeSpan.FromMinutes(1),
                });
    }
}
