using Forge.Infrastructure.Capacity;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Forge.IntegrationTests.Database;

/// <summary><c>forge-tools db lock</c> freezes the data inside PostgreSQL, and the capacity monitor sees it.</summary>
[Collection(PostgresCollection.Name)]
public sealed class CapacityLockTests(PostgresFixture db)
{
    private ForgeDbContext AdminContext()
    {
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, db.AdminConnection);
        return new ForgeDbContext(options.Options);
    }

    private CapacityMonitor Monitor(CapacityOptions capacity)
    {
        var options = new ForgeOptions { Capacity = capacity };
        options.Database.Runtime = db.RuntimeConnection;
        return new CapacityMonitor(new Monitored(options), new ForgeDataSources(Options.Create(options)), NullLogger<CapacityMonitor>.Instance);
    }

    private async Task WriteAsRuntimeAsync()
    {
        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(db.RuntimeConnection) { Pooling = false }.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("UPDATE forge.branches SET name = name WHERE false", connection);
        await command.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Lock_makes_the_application_roles_read_only_until_unlocked()
    {
        await using var admin = AdminContext();
        var monitor = Monitor(new CapacityOptions());
        try
        {
            await DatabaseWriteLock.SetAsync(admin, locked: true);
            (await DatabaseWriteLock.LockedRolesAsync(admin)).Should().Contain(["forge_jobs", "forge_runtime"]);

            var write = () => WriteAsRuntimeAsync();
            (await write.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("25006");

            await monitor.RefreshAsync(CancellationToken.None);
            monitor.Current.Should().Match<CapacityStatus>(s => s.Level == CapacityLevel.Locked && s.Reason == "database-read-only");

            // The admin role is never locked, so an operator can still free space.
            await db.ExecuteAsync("UPDATE forge.branches SET name = name WHERE false");
        }
        finally
        {
            await DatabaseWriteLock.SetAsync(admin, locked: false);
            NpgsqlConnection.ClearAllPools();
        }

        (await DatabaseWriteLock.LockedRolesAsync(admin)).Should().BeEmpty();
        await WriteAsRuntimeAsync();
        await monitor.RefreshAsync(CancellationToken.None);
        monitor.Current.Level.Should().Be(CapacityLevel.Normal);
    }

    [Fact]
    public async Task Monitor_locks_writes_when_the_database_passes_its_size_limit()
    {
        await using var admin = AdminContext();
        var (bytes, connections, maxConnections) = await DatabaseWriteLock.UsageAsync(admin);
        bytes.Should().BePositive();
        connections.Should().BePositive();
        maxConnections.Should().BeGreaterThan(connections);

        var monitor = Monitor(new CapacityOptions { DatabaseSizeLimitMb = 1 });
        await monitor.RefreshAsync(CancellationToken.None);
        monitor.Current.Should().Match<CapacityStatus>(s => s.Level == CapacityLevel.Locked && s.Reason == "database-size" && s.DatabaseSizeRatio > 1);

        var roomy = Monitor(new CapacityOptions { DatabaseSizeLimitMb = 1_000_000 });
        await roomy.RefreshAsync(CancellationToken.None);
        roomy.Current.Level.Should().Be(CapacityLevel.Normal);
    }

    private sealed class Monitored(ForgeOptions value) : IOptionsMonitor<ForgeOptions>
    {
        public ForgeOptions CurrentValue => value;

        public ForgeOptions Get(string? name) => value;

        public IDisposable? OnChange(Action<ForgeOptions, string?> listener) => null;
    }
}
