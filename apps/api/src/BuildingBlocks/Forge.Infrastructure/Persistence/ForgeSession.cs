using System.Data;
using Forge.Application.Abstractions;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Decides which connection a statement of this request (or job) runs on. Inside a transaction every statement shares
/// the transaction's connection. Outside one, a statement borrows a pooled connection and gives it back as soon as it is
/// done, so a request never keeps one while it waits for a door device, a payment provider or the browser. A pool of a
/// few connections then serves many requests at once: the way pgbouncer's transaction mode works.
/// </summary>
internal sealed class ForgeSession(NpgsqlDataSource source, RowSecurity? rowSecurity = null, DataScope? start = null) : IDataScope
{
    /// <summary>Names the scope for the current transaction only, so it is safe on a pooled connection.</summary>
    private const string ScopeSql =
        "SELECT set_config('forge.purpose',$1,true),set_config('forge.organization_id',$2,true),set_config('forge.branch_ids',$3,true)";

    private readonly bool _rowSecurity = rowSecurity?.Enabled ?? false;
    private NpgsqlTransaction? _transaction;
    private DataScope? _scope = start;

    public DataScope? Scope => _scope;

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

    public async Task LimitToAsync(DataScope scope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(scope);
        _scope = scope;
        await SendScopeAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Tells the open transaction, if there is one, which rows it may see.</summary>
    public async Task SendScopeAsync(CancellationToken cancellationToken)
    {
        if (!_rowSecurity || _scope is null || _transaction is not { } transaction)
        {
            return;
        }

        await using var command = new NpgsqlCommand(ScopeSql, transaction.Connection, transaction);
        AddScope(command.Parameters, _scope);
        await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private static void AddScope(NpgsqlParameterCollection parameters, DataScope scope)
    {
        parameters.Add(new NpgsqlParameter<string> { TypedValue = scope.Purpose });
        parameters.Add(new NpgsqlParameter<string> { TypedValue = scope.OrganizationId ?? string.Empty });
        parameters.Add(new NpgsqlParameter<string> { TypedValue = string.Join(',', scope.BranchIds) });
    }

    /// <summary>A command on the right connection. Disposing it returns a borrowed connection to the pool.</summary>
    public async Task<SessionCommand> CommandAsync(string sql, CancellationToken cancellationToken)
    {
        if (_transaction is { } transaction)
        {
            return new SessionCommand(new NpgsqlBatch(transaction.Connection, transaction), sql, borrowed: null);
        }

        var connection = await source.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        var batch = new NpgsqlBatch(connection);
        if (_rowSecurity && _scope is not null)
        {
            // Both statements travel together and form one implicit transaction, so the scope ends with the statement.
            var limit = new NpgsqlBatchCommand(ScopeSql);
            AddScope(limit.Parameters, _scope);
            batch.BatchCommands.Add(limit);
        }

        return new SessionCommand(batch, sql, connection);
    }
}

/// <summary>One statement, with its scope before it where it needs one, and the connection borrowed for it.</summary>
internal sealed class SessionCommand : IAsyncDisposable
{
    private readonly NpgsqlBatch _batch;
    private readonly NpgsqlConnection? _borrowed;
    private readonly NpgsqlBatchCommand _statement;

    public SessionCommand(NpgsqlBatch batch, string sql, NpgsqlConnection? borrowed)
    {
#pragma warning disable CA2100 // SQL text is a module constant; values are always bound parameters.
        _statement = new NpgsqlBatchCommand(sql);
#pragma warning restore CA2100
        batch.BatchCommands.Add(_statement);
        (_batch, _borrowed) = (batch, borrowed);
    }

    public NpgsqlParameterCollection Parameters => _statement.Parameters;

    /// <summary>A reader on the statement's own rows.</summary>
    public async Task<NpgsqlDataReader> ReadAsync(CommandBehavior behavior, CancellationToken cancellationToken)
    {
        var scoped = _batch.BatchCommands.Count > 1;
        // SingleRow would stop at the scope's row.
        var reader = await _batch.ExecuteReaderAsync(scoped ? behavior & ~CommandBehavior.SingleRow : behavior, cancellationToken).ConfigureAwait(false);
        try
        {
            if (scoped)
            {
                await reader.NextResultAsync(cancellationToken).ConfigureAwait(false);
            }

            return reader;
        }
        catch
        {
            await reader.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    public Task<int> ExecuteAsync(CancellationToken cancellationToken) => _batch.ExecuteNonQueryAsync(cancellationToken);

    public async ValueTask DisposeAsync()
    {
        await _batch.DisposeAsync().ConfigureAwait(false);
        if (_borrowed is not null)
        {
            await _borrowed.DisposeAsync().ConfigureAwait(false);
        }
    }
}
