using System.Data.Common;

namespace Forge.Application.Abstractions;

/// <summary>
/// Runs SQL on the request's connection, inside the ambient <see cref="IUnitOfWork"/> transaction when there is one.
/// Parameters are positional (<c>$1</c>, <c>$2</c>, …) so statements are ported from the BFF verbatim; a null argument
/// is sent as SQL NULL. Modules call this only from their <c>Infrastructure</c> stores, never from endpoints.
/// </summary>
public interface ISqlExecutor
{
    Task<IReadOnlyList<T>> QueryAsync<T>(string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken);

    /// <summary>The first row, or <c>default</c> when the query returns none (<c>db.one()</c>).</summary>
    Task<T?> QuerySingleAsync<T>(string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken);

    /// <summary>Executes a statement and returns the affected row count.</summary>
    Task<int> ExecuteAsync(string sql, IReadOnlyList<object?> args, CancellationToken cancellationToken);

    /// <summary>Streams rows one at a time (large exports); the enumeration must finish while the request scope lives.</summary>
    IAsyncEnumerable<T> StreamAsync<T>(string sql, IReadOnlyList<object?> args, Func<DbDataReader, T> map, CancellationToken cancellationToken);
}
