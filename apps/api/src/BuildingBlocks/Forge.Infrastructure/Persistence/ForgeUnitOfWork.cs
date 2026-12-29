using System.Globalization;
using Forge.Application.Abstractions;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Transaction runner with the semantics of <c>db.transaction()</c> in platform/postgres.ts:
/// the outermost call issues <c>BEGIN</c> plus, in the same round trip, a transaction-local
/// <c>statement_timeout</c> of 30 s and <c>lock_timeout</c> of 5 s; nested calls use <c>SAVEPOINT forge_sp_{depth}</c>.
/// </summary>
internal sealed class ForgeUnitOfWork(ForgeSession session) : IUnitOfWork
{
    private int _depth;

    public async Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(action);
        if (session.Transaction is { } current)
        {
            return await RunNestedAsync(current, action, cancellationToken).ConfigureAwait(false);
        }

        return await session.WithTransactionAsync(
            async transaction =>
            {
                try
                {
                    await SetLimitsAsync(transaction, cancellationToken).ConfigureAwait(false);
                    await session.SendScopeAsync(cancellationToken).ConfigureAwait(false);
                    var result = await action(cancellationToken).ConfigureAwait(false);
                    await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                    return result;
                }
                catch
                {
                    await UndoAsync(() => transaction.RollbackAsync(CancellationToken.None)).ConfigureAwait(false);
                    throw;
                }
            },
            cancellationToken).ConfigureAwait(false);
    }

    private static async Task SetLimitsAsync(NpgsqlTransaction transaction, CancellationToken cancellationToken)
    {
        await using var limits = new NpgsqlCommand(
            "SELECT set_config('statement_timeout', '30000', true), set_config('lock_timeout', '5000', true)", transaction.Connection, transaction);
        await limits.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<T> RunNestedAsync<T>(NpgsqlTransaction current, Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken)
    {
        var savepoint = string.Create(CultureInfo.InvariantCulture, $"forge_sp_{++_depth}");
        var scope = session.Scope;
        try
        {
            await current.SaveAsync(savepoint, cancellationToken).ConfigureAwait(false);
            var result = await action(cancellationToken).ConfigureAwait(false);
            await current.ReleaseAsync(savepoint, cancellationToken).ConfigureAwait(false);
            return result;
        }
        catch
        {
            await UndoAsync(async () =>
            {
                await current.RollbackAsync(savepoint, CancellationToken.None).ConfigureAwait(false);
                if (session.Scope != scope)
                {
                    // The database went back to the scope from before the savepoint.
                    await session.SendScopeAsync(CancellationToken.None).ConfigureAwait(false);
                }
            }).ConfigureAwait(false);
            throw;
        }
        finally
        {
            _depth--;
        }
    }

    /// <summary>
    /// A lost connection cannot be rolled back (PostgreSQL has already done it). The first error is the one worth
    /// reporting, so a failed rollback does not replace it.
    /// </summary>
    private static async Task UndoAsync(Func<Task> rollback)
    {
        try
        {
            await rollback().ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is NpgsqlException or InvalidOperationException)
        {
            // Disposing the transaction and its connection ends whatever is left.
        }
    }
}
