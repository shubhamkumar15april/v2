namespace Forge.Application.Abstractions;

/// <summary>
/// Whether the database has a column that a waiting migration adds (<c>services/table-ready.ts</c>). A database gets its
/// updates after the code, and a statement that names a missing column would end the caller's transaction.
/// </summary>
public interface IDatabaseSchema
{
    /// <param name="table">With its schema: <c>forge.reminder_jobs</c>.</param>
    /// <param name="column">The column's name.</param>
    /// <param name="cancellationToken">Cancels the check.</param>
    Task<bool> HasColumnAsync(string table, string column, CancellationToken cancellationToken);
}
