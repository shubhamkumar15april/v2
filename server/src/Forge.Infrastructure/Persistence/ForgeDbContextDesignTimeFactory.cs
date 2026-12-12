using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Used by <c>dotnet ef</c> only. Reads <c>Forge__Database__Migrator</c> (falls back to a local placeholder so
/// <c>migrations add</c> works without a database).
/// </summary>
internal sealed class ForgeDbContextDesignTimeFactory : IDesignTimeDbContextFactory<ForgeDbContext>
{
    public ForgeDbContext CreateDbContext(string[] args)
    {
        var connection = Environment.GetEnvironmentVariable("Forge__Database__Migrator")
            ?? "Host=localhost;Port=5432;Database=forge;Username=forge_migrator";
        var builder = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(builder, PostgresConnectionString.Parse(connection).ConnectionString);
        return new ForgeDbContext(builder.Options);
    }
}
