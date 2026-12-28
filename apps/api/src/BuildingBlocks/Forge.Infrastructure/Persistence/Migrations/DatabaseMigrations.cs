using Forge.Infrastructure.Persistence.Baseline;
using Npgsql;

namespace Forge.Infrastructure.Persistence.Migrations;

/// <summary>
/// Applies the SQL migrations the .NET backend owns. The first one is the baseline (<see cref="BaselineScripts"/>); the
/// others are the <c>.sql</c> files beside this class, embedded and run in name order. Each runs once, in its own
/// transaction. The history table keeps the name and columns Entity Framework gave it, so databases created or adopted
/// before the move to plain Npgsql carry on without a change.
/// </summary>
public static class DatabaseMigrations
{
    public const string Baseline = "20261212135157_ForgeBaseline";

    private const string ResourcePrefix = "Forge.Migration.";

    /// <summary>In <c>public</c>, because the baseline creates the <c>forge</c> schema itself.</summary>
    private const string CreateHistory = """
        CREATE TABLE IF NOT EXISTS public."__EFMigrationsHistory" (
          "MigrationId" character varying(150) NOT NULL,
          "ProductVersion" character varying(32) NOT NULL,
          CONSTRAINT "PK___EFMigrationsHistory" PRIMARY KEY ("MigrationId"))
        """;

    /// <summary>Every migration id, in the order they run.</summary>
    public static IReadOnlyList<string> All { get; } =
    [
        Baseline,
        .. typeof(DatabaseMigrations).Assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith(ResourcePrefix, StringComparison.Ordinal))
            .Select(name => name[ResourcePrefix.Length..^".sql".Length])
            .Order(StringComparer.Ordinal),
    ];

    public static async Task<IReadOnlyList<string>> AppliedAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        await using (var exists = admin.CreateCommand("SELECT to_regclass('public.\"__EFMigrationsHistory\"') IS NOT NULL"))
        {
            if (await exists.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is not true)
            {
                return [];
            }
        }

        await using var command = admin.CreateCommand("SELECT \"MigrationId\" FROM public.\"__EFMigrationsHistory\" ORDER BY 1");
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var applied = new List<string>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            applied.Add(reader.GetString(0));
        }

        return applied;
    }

    public static async Task<IReadOnlyList<string>> PendingAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        var applied = await AppliedAsync(admin, cancellationToken).ConfigureAwait(false);
        return All.Except(applied, StringComparer.Ordinal).ToList();
    }

    /// <summary>Applies what is pending and returns the ids it applied.</summary>
    public static async Task<IReadOnlyList<string>> MigrateAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        var done = new List<string>();
        foreach (var id in await PendingAsync(admin, cancellationToken).ConfigureAwait(false))
        {
            if (await RecordAsync(admin, id, Scripts(id), cancellationToken).ConfigureAwait(false))
            {
                done.Add(id);
            }
        }

        return done;
    }

    /// <summary>
    /// Records the baseline as applied on a database that the Supabase migrations created (production during
    /// coexistence), so later migrations apply on top without running it again. False when it was recorded already.
    /// </summary>
    public static async Task<bool> AdoptBaselineAsync(NpgsqlDataSource admin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        await using (var exists = admin.CreateCommand("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'forge')"))
        {
            if (await exists.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is not true)
            {
                throw new InvalidOperationException("Schema 'forge' does not exist; run 'db migrate' to create it instead of adopting.");
            }
        }

        return await RecordAsync(admin, Baseline, [], cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Runs one migration and records it, together. The lock makes a second runner wait, then find it done.</summary>
    private static async Task<bool> RecordAsync(NpgsqlDataSource admin, string id, IReadOnlyList<string> scripts, CancellationToken cancellationToken)
    {
        await using var connection = await admin.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await RunAsync("SELECT pg_advisory_xact_lock(hashtext('forge-migrations'))").ConfigureAwait(false);
        await RunAsync(CreateHistory).ConfigureAwait(false);
        var added = await RunAsync(
            "INSERT INTO public.\"__EFMigrationsHistory\" (\"MigrationId\",\"ProductVersion\") VALUES ($1,'npgsql') ON CONFLICT DO NOTHING", id).ConfigureAwait(false);
        if (added == 0)
        {
            return false;
        }

        foreach (var script in scripts)
        {
            await RunAsync(script).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return true;

        async Task<int> RunAsync(string sql, params string[] args)
        {
#pragma warning disable CA2100 // Embedded migration scripts and the constants above.
            await using var command = new NpgsqlCommand(sql, connection, transaction) { CommandTimeout = 600 };
#pragma warning restore CA2100
            foreach (var arg in args)
            {
                command.Parameters.Add(new NpgsqlParameter { Value = arg });
            }

            return await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    private static List<string> Scripts(string id)
    {
        if (id == Baseline)
        {
            return BaselineScripts.Load().Select(script => script.Sql).ToList();
        }

        using var stream = typeof(DatabaseMigrations).Assembly.GetManifestResourceStream($"{ResourcePrefix}{id}.sql")
            ?? throw new InvalidOperationException($"Migration {id} is missing from Forge.Infrastructure.");
        using var reader = new StreamReader(stream);
        return [reader.ReadToEnd()];
    }
}
