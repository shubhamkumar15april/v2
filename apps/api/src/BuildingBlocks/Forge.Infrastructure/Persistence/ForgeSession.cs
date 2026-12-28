using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Decides which connection a statement of this request (or job) runs on. Inside a transaction every statement shares
/// the transaction's connection. Outside one, a statement borrows a pooled connection and gives it back as soon as it is
/// done, so a request never keeps one while it waits for a door device, a payment provider or the browser. A pool of a
/// few connections then serves many requests at once: the way pgbouncer's transaction mode works.
/// </summary>
internal sealed class ForgeSession(NpgsqlDataSource source)
{
    private NpgsqlTransaction? _transaction;

    public NpgsqlTransaction? Transaction => _transaction;

    /// <summary>Runs <paramref name="action"/> on one connection, in a new transaction that the caller ends.</summary>
    public async Task<T> WithTransactionAsync<T>(Func<NpgsqlTransaction, Task<T>> action, CancellationToken cancellationToken)
    {
        if (_transaction is not null)
        {
            throw new InvalidOperationException("A transaction is already open; use a savepoint.");
        }

        await using var connection = await source.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        _transaction = transaction;
        try
        {
            return await action(transaction).ConfigureAwait(false);
        }
        finally
        {
            _transaction = null;
        }
    }

    /// <summary>A command on the right connection. Disposing it returns a borrowed connection to the pool.</summary>
    public async Task<SessionCommand> CommandAsync(string sql, CancellationToken cancellationToken)
    {
#pragma warning disable CA2100 // SQL text is a module constant; values are always bound parameters.
        if (_transaction is { } transaction)
        {
            return new SessionCommand(new NpgsqlCommand(sql, transaction.Connection, transaction), borrowed: null);
        }

        var connection = await source.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        return new SessionCommand(new NpgsqlCommand(sql, connection), connection);
#pragma warning restore CA2100
    }
}

/// <summary>A command and, outside a transaction, the connection borrowed for it.</summary>
internal sealed class SessionCommand(NpgsqlCommand command, NpgsqlConnection? borrowed) : IAsyncDisposable
{
    public NpgsqlCommand Command => command;

    public async ValueTask DisposeAsync()
    {
        await command.DisposeAsync().ConfigureAwait(false);
        if (borrowed is not null)
        {
            await borrowed.DisposeAsync().ConfigureAwait(false);
        }
    }
}
