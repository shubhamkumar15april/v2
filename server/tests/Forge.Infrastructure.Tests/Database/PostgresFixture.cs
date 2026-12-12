using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Forge.Infrastructure.Tests.Database;

/// <summary>
/// PostgreSQL 17 container migrated with the real EF migrations (baseline SQL + worker role). Exposes connection
/// strings for the superuser (seeding) and the restricted <c>forge_runtime</c> / <c>forge_jobs</c> roles.
/// </summary>
public sealed class PostgresFixture : IAsyncLifetime
{
    public const string RuntimePassword = "runtime-test-password-0123456789abcdef";
    public const string JobsPassword = "jobs-test-password-0123456789abcdef";

    private readonly PostgreSqlContainer _container = new PostgreSqlBuilder("postgres:17-alpine")
        .WithDatabase("forge")
        .WithUsername("postgres")
        .WithPassword("postgres")
        .Build();

    public string AdminConnection { get; private set; } = string.Empty;

    public string RuntimeConnection => WithUser("forge_runtime", RuntimePassword);

    public string JobsConnection => WithUser("forge_jobs", JobsPassword);

    public async ValueTask InitializeAsync()
    {
        await _container.StartAsync();
        AdminConnection = _container.GetConnectionString();
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, AdminConnection);
        await using var db = new ForgeDbContext(options.Options);
        await db.Database.MigrateAsync();
        await RolePasswords.SetAsync(db, "forge_runtime", RuntimePassword);
        await RolePasswords.SetAsync(db, "forge_jobs", JobsPassword);
    }

    public async ValueTask DisposeAsync() => await _container.DisposeAsync();

    public async Task ExecuteAsync(string sql, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(AdminConnection);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        await command.ExecuteNonQueryAsync();
    }

    public async Task<T?> ScalarAsync<T>(string sql, string? connectionString = null, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(connectionString ?? AdminConnection);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        var result = await command.ExecuteScalarAsync();
        return result is null or DBNull ? default : (T)result;
    }

    /// <summary>A DbContext on the restricted runtime role, like the API uses.</summary>
    public ForgeDbContext CreateRuntimeContext()
    {
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, ForgeDataSources.Build(RuntimeConnection, new DatabaseOptions { PoolMax = 4 }, "forge-tests"));
        return new ForgeDbContext(options.Options);
    }

    private string WithUser(string user, string password) =>
        new NpgsqlConnectionStringBuilder(AdminConnection) { Username = user, Password = password }.ConnectionString;
}

[CollectionDefinition(Name)]
public sealed class PostgresCollection : ICollectionFixture<PostgresFixture>
{
    public const string Name = "postgres";
}
