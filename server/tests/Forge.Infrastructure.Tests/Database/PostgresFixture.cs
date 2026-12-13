using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Tests.Database;

/// <summary>
/// The shared migrated PostgreSQL 17 database (<see cref="ForgeTestDatabase"/>) plus a DbContext on the restricted
/// runtime role, for the Infrastructure integration suites.
/// </summary>
public sealed class PostgresFixture : ForgeTestDatabase
{
    /// <summary>A DbContext on the restricted runtime role, like the API uses.</summary>
    public ForgeDbContext CreateRuntimeContext()
    {
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, ForgeDataSources.Build(RuntimeConnection, new DatabaseOptions { PoolMax = 4 }, "forge-tests"));
        return new ForgeDbContext(options.Options);
    }
}

[CollectionDefinition(Name)]
public sealed class PostgresCollection : ICollectionFixture<PostgresFixture>
{
    public const string Name = "postgres";
}
