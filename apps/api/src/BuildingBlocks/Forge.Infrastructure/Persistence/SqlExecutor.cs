using System.Data;
using System.Data.Common;
using System.Runtime.CompilerServices;
using Forge.Application.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// <see cref="ISqlExecutor"/> on the <see cref="ForgeDbContext"/> connection, so raw SQL, EF writes and audit rows share
/// the transaction opened by <see cref="ForgeUnitOfWork"/>. Positional parameters keep BFF statements byte-identical.
/// </summary>
internal sealed class SqlExecutor(ForgeDbContext db) : ISqlExecutor
{
    public async Task<IReadOnlyList<T>> QueryAsync<T>(
        string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(map);
        await using var command = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var rows = new List<T>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            rows.Add(map(reader));
        }

        return rows;
    }

    public async Task<T?> QuerySingleAsync<T>(
        string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(map);
        await using var command = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleRow, cancellationToken).ConfigureAwait(false);
        return await reader.ReadAsync(cancellationToken).ConfigureAwait(false) ? map(reader) : default;
    }

    public async IAsyncEnumerable<T> StreamAsync<T>(
        string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(map);
        await using var command = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            yield return map(reader);
        }
    }

    public async Task<int> ExecuteAsync(string sql, IReadOnlyList<object?> args, CancellationToken cancellationToken)
    {
        await using var command = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        return await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<NpgsqlCommand> CreateCommandAsync(string sql, IReadOnlyList<object?> args, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sql);
        ArgumentNullException.ThrowIfNull(args);
        var connection = (NpgsqlConnection)db.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await db.Database.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        }

#pragma warning disable CA2100 // SQL text is a module constant; values are always bound parameters.
        var command = new NpgsqlCommand(sql, connection)
        {
            Transaction = db.Database.CurrentTransaction?.GetDbTransaction() as NpgsqlTransaction,
        };
#pragma warning restore CA2100
        foreach (var arg in args)
        {
            // node-postgres sends text and null parameters untyped and lets PostgreSQL infer them from the statement
            // (for example `due_on < $2` with a "YYYY-MM-DD" string). Unknown keeps the BFF SQL working unchanged.
            command.Parameters.Add(arg is null or string
                ? new NpgsqlParameter { Value = arg ?? DBNull.Value, NpgsqlDbType = NpgsqlTypes.NpgsqlDbType.Unknown }
                : new NpgsqlParameter { Value = arg });
        }

        return command;
    }
}
