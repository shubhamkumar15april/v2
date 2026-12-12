using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>Single place for EF Core provider configuration (runtime, tools and design time).</summary>
public static class ForgeDbContextOptions
{
    /// <summary>EF migrations history lives in <c>public</c> so the baseline can create the <c>forge</c> schema itself.</summary>
    public const string HistoryTable = "__EFMigrationsHistory";

    public const string HistorySchema = "public";

    public static void Configure(DbContextOptionsBuilder builder, NpgsqlDataSource dataSource)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseNpgsql(dataSource, Provider);
        Common(builder);
    }

    public static void Configure(DbContextOptionsBuilder builder, string connectionString)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseNpgsql(connectionString, Provider);
        Common(builder);
    }

    private static void Provider(Npgsql.EntityFrameworkCore.PostgreSQL.Infrastructure.NpgsqlDbContextOptionsBuilder npgsql)
    {
        npgsql.UseNodaTime();
        npgsql.MigrationsHistoryTable(HistoryTable, HistorySchema);
        npgsql.MigrationsAssembly(typeof(ForgeDbContext).Assembly.GetName().Name);
    }

    private static void Common(DbContextOptionsBuilder builder)
    {
        builder.UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking);
        builder.AddInterceptors(new AppendOnlyGuardInterceptor());
    }
}
