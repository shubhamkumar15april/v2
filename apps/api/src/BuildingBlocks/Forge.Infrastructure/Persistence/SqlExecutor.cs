using System.Data;
using System.Data.Common;
using System.Runtime.CompilerServices;
using Forge.Application.Abstractions;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// <see cref="ISqlExecutor"/> on plain Npgsql. <see cref="ForgeSession"/> picks the connection, so statements, audit rows
/// and idempotency rows share the transaction opened by <see cref="ForgeUnitOfWork"/>. Positional parameters keep BFF
/// statements byte-identical.
/// </summary>
internal sealed class SqlExecutor(ForgeSession session) : ISqlExecutor
{
    public async Task<IReadOnlyList<T>> QueryAsync<T>(
        string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(map);
        await using var lease = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await lease.Command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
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
        await using var lease = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await lease.Command.ExecuteReaderAsync(CommandBehavior.SingleRow, cancellationToken).ConfigureAwait(false);
        return await reader.ReadAsync(cancellationToken).ConfigureAwait(false) ? map(reader) : default;
    }

    public async IAsyncEnumerable<T> StreamAsync<T>(
        string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(map);
        await using var lease = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        await using var reader = await lease.Command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            yield return map(reader);
        }
    }

    public async Task<int> ExecuteAsync(string sql, IReadOnlyList<object?> args, CancellationToken cancellationToken)
    {
        await using var lease = await CreateCommandAsync(sql, args, cancellationToken).ConfigureAwait(false);
        return await lease.Command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<SessionCommand> CreateCommandAsync(string sql, IReadOnlyList<object?> args, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sql);
        ArgumentNullException.ThrowIfNull(args);
        var lease = await session.CommandAsync(sql, cancellationToken).ConfigureAwait(false);
        foreach (var arg in args)
        {
            // node-postgres sends text and null parameters untyped and lets PostgreSQL infer them from the statement
            // (for example `due_on < $2` with a "YYYY-MM-DD" string). Unknown keeps the BFF SQL working unchanged.
            lease.Command.Parameters.Add(arg is null or string
                ? new NpgsqlParameter { Value = arg ?? DBNull.Value, NpgsqlDbType = NpgsqlTypes.NpgsqlDbType.Unknown }
                : new NpgsqlParameter { Value = arg });
        }

        return lease;
    }
}
