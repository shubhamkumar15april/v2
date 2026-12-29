using Forge.Application.Abstractions;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Npgsql;

namespace Forge.IntegrationTests.Database;

/// <summary>
/// The shared migrated PostgreSQL 17 database (<see cref="ForgeTestDatabase"/>) plus the data access of one
/// request on the restricted runtime role, for the Infrastructure integration suites.
/// </summary>
public sealed class PostgresFixture : ForgeTestDatabase
{
    internal static ForgeSession SystemSession(NpgsqlDataSource source) =>
        new(source, RowSecurity.Parse(Environment.GetEnvironmentVariable(RowSecurity.Setting)), DataScope.System);

    /// <summary>The runtime role's pool, like the API's.</summary>
    public NpgsqlDataSource CreateRuntimeSource(int poolMax = 4) =>
        ForgeDataSources.Build(RuntimeConnection, new DatabaseOptions { PoolMax = poolMax }, "forge-tests");
}

[CollectionDefinition(Name)]
public sealed class PostgresCollection : ICollectionFixture<PostgresFixture>
{
    public const string Name = "postgres";
}
