using Npgsql;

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

    public static async Task SetAsync(NpgsqlDataSource admin, bool locked, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        // Built server-side with format('%I'), so a role name is never concatenated into SQL by the client.
        var statements = new List<string>();
        await using (var command = admin.CreateCommand(
            """
            SELECT format(CASE WHEN $1 THEN 'ALTER ROLE %I SET default_transaction_read_only = on' ELSE 'ALTER ROLE %I RESET default_transaction_read_only' END, rolname)
            FROM pg_roles WHERE rolname = ANY ($2) ORDER BY rolname
            """))
        {
            command.Parameters.Add(new NpgsqlParameter { Value = locked });
            command.Parameters.Add(new NpgsqlParameter { Value = Roles });
            await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                statements.Add(reader.GetString(0));
            }
        }

        foreach (var statement in statements)
        {
            await using var alter = admin.CreateCommand(statement);
            await alter.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }

        try
        {
            await using var reset = admin.CreateCommand(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ANY ($1) AND pid <> pg_backend_pid()");
            reset.Parameters.Add(new NpgsqlParameter { Value = Roles });
            await reset.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (PostgresException ex) when (ex.SqlState == "42501")
        {
            // Without pg_signal_backend, open connections pick the setting up when the pool recycles them;
            // the API's capacity monitor still pauses writes on its next sample.
        }
    }

    /// <summary>Roles that currently carry the read-only setting.</summary>
    public static async Task<IReadOnlyList<string>> LockedRolesAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        await using var command = admin.CreateCommand(
            """
            SELECT r.rolname FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
            WHERE 'default_transaction_read_only=on' = ANY (s.setconfig) ORDER BY r.rolname
            """);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var roles = new List<string>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            roles.Add(reader.GetString(0));
        }

        return roles;
    }

    /// <summary>Database size in bytes and connections in use.</summary>
    public static async Task<(long Bytes, int Connections, int MaxConnections)> UsageAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        await using var command = admin.CreateCommand(
            """
            SELECT pg_database_size(current_database()),
                   (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()),
                   current_setting('max_connections')::int
            """);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        await reader.ReadAsync(cancellationToken).ConfigureAwait(false);
        return (reader.GetInt64(0), reader.GetInt32(1), reader.GetInt32(2));
    }
}
