using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// The hard write lock: <c>ALTER ROLE … SET default_transaction_read_only</c> on the application roles, so every new
/// connection of the API, the worker, the importer and the legacy BFF is read-only inside PostgreSQL itself (SQLSTATE
/// 25006 on any write, answered as 503 <c>service-paused</c>). Existing connections are ended so the lock applies at
/// once. The admin/migrator role is never locked, so an operator can still free space or repair data.
/// </summary>
public static class DatabaseWriteLock
{
    private static readonly string[] Roles = ["forge_runtime", "forge_jobs", "forge_importer"];

    public static async Task SetAsync(ForgeDbContext db, bool locked, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        foreach (var role in Roles)
        {
            var exists = await db.Database
                .SqlQuery<bool>($"SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = {role}) AS \"Value\"")
                .SingleAsync(cancellationToken).ConfigureAwait(false);
            if (!exists)
            {
                continue;
            }

            // Built server-side with format('%I'), so the role name is never concatenated into SQL by the client.
            var statement = await db.Database
                .SqlQuery<string>($"SELECT format(CASE WHEN {locked} THEN 'ALTER ROLE %I SET default_transaction_read_only = on' ELSE 'ALTER ROLE %I RESET default_transaction_read_only' END, {role}) AS \"Value\"")
                .SingleAsync(cancellationToken).ConfigureAwait(false);
            await db.Database.ExecuteSqlRawAsync(statement, cancellationToken).ConfigureAwait(false);
        }

        try
        {
            await db.Database.ExecuteSqlAsync(
                $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ANY ({Roles}) AND pid <> pg_backend_pid()",
                cancellationToken).ConfigureAwait(false);
        }
        catch (Npgsql.PostgresException ex) when (ex.SqlState == "42501")
        {
            // Without pg_signal_backend, open connections pick the setting up when the pool recycles them;
            // the API's capacity monitor still pauses writes on its next sample.
        }
    }

    /// <summary>Roles that currently carry the read-only setting.</summary>
    public static async Task<IReadOnlyList<string>> LockedRolesAsync(ForgeDbContext db, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        return await db.Database.SqlQuery<string>($"""
            SELECT r.rolname AS "Value" FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
            WHERE 'default_transaction_read_only=on' = ANY (s.setconfig) ORDER BY r.rolname
            """).ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Database size in bytes and connections in use.</summary>
    public static async Task<(long Bytes, int Connections, int MaxConnections)> UsageAsync(ForgeDbContext db, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        var row = await db.Database.SqlQuery<UsageRow>($"""
            SELECT pg_database_size(current_database()) AS "Bytes",
                   (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS "Connections",
                   current_setting('max_connections')::int AS "MaxConnections"
            """).SingleAsync(cancellationToken).ConfigureAwait(false);
        return (row.Bytes, row.Connections, row.MaxConnections);
    }

    private sealed record UsageRow(long Bytes, int Connections, int MaxConnections);
}
