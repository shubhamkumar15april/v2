using System.Globalization;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Transaction runner with the semantics of <c>db.transaction()</c> in platform/postgres.ts:
/// the outermost call issues <c>BEGIN</c> plus <c>SET LOCAL statement_timeout = 30000</c> and
/// <c>SET LOCAL lock_timeout = 5000</c>; nested calls use <c>SAVEPOINT forge_sp_{depth}</c>.
/// Pending EF changes are saved before commit so EF writes and raw SQL share one transaction.
/// </summary>
public sealed class ForgeUnitOfWork(ForgeDbContext db) : Forge.Application.Abstractions.IUnitOfWork
{
    private int _depth;

    public async Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(action);
        if (_depth > 0)
        {
            return await RunNestedAsync(action, cancellationToken).ConfigureAwait(false);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlRawAsync("SET LOCAL statement_timeout = 30000", cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlRawAsync("SET LOCAL lock_timeout = 5000", cancellationToken).ConfigureAwait(false);
        _depth = 1;
        try
        {
            var result = await action(cancellationToken).ConfigureAwait(false);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return result;
        }
        catch
        {
            await transaction.RollbackAsync(CancellationToken.None).ConfigureAwait(false);
            db.ChangeTracker.Clear();
            throw;
        }
        finally
        {
            _depth = 0;
        }
    }

    public Task InTransactionAsync(Func<CancellationToken, Task> action, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(action);
        return InTransactionAsync<bool>(
            async ct =>
            {
                await action(ct).ConfigureAwait(false);
                return true;
            },
            cancellationToken);
    }

    private async Task<T> RunNestedAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken)
    {
        var current = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Nested transaction requested without an outer transaction.");
        var savepoint = string.Create(CultureInfo.InvariantCulture, $"forge_sp_{_depth}");
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await current.CreateSavepointAsync(savepoint, cancellationToken).ConfigureAwait(false);
        _depth += 1;
        try
        {
            var result = await action(cancellationToken).ConfigureAwait(false);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await current.ReleaseSavepointAsync(savepoint, cancellationToken).ConfigureAwait(false);
            return result;
        }
        catch
        {
            await current.RollbackToSavepointAsync(savepoint, CancellationToken.None).ConfigureAwait(false);
            throw;
        }
        finally
        {
            _depth -= 1;
        }
    }
}
