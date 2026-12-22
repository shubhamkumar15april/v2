namespace Forge.Application.Abstractions;

/// <summary>
/// One database transaction per write (<c>db.transaction()</c> in platform/postgres.ts). Everything a use case does
/// inside <see cref="InTransactionAsync{T}"/> (SQL through <see cref="ISqlExecutor"/>, audit rows, idempotency rows)
/// commits or rolls back together. Nested calls become savepoints.
/// </summary>
public interface IUnitOfWork
{
    Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken = default);
}
