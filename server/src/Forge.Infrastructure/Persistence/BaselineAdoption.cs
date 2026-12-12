using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Records the baseline migration as applied on a database that was created by the Supabase migrations
/// (production during coexistence), so later EF migrations apply on top without re-running the baseline.
/// Refuses to run when the <c>forge</c> schema does not exist.
/// </summary>
public static class BaselineAdoption
{
    public static async Task<bool> AdoptAsync(ForgeDbContext db, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        var schemaExists = await db.Database
            .SqlQueryRaw<bool>("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'forge') AS \"Value\"")
            .SingleAsync(cancellationToken).ConfigureAwait(false);
        if (!schemaExists)
        {
            throw new InvalidOperationException("Schema 'forge' does not exist; run 'db migrate' to create it instead of adopting.");
        }

        var baseline = db.Database.GetMigrations().First();
        var history = db.GetService<IHistoryRepository>();
        await db.Database.ExecuteSqlRawAsync(history.GetCreateIfNotExistsScript(), cancellationToken).ConfigureAwait(false);
        var applied = await history.GetAppliedMigrationsAsync(cancellationToken).ConfigureAwait(false);
        if (applied.Any(m => m.MigrationId == baseline))
        {
            return false;
        }

        var productVersion = typeof(DbContext).Assembly.GetName().Version?.ToString(3) ?? "10.0.0";
        await db.Database.ExecuteSqlRawAsync(
            history.GetInsertScript(new HistoryRow(baseline, productVersion)),
            cancellationToken).ConfigureAwait(false);
        return true;
    }
}
