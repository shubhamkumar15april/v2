using System.Collections.Concurrent;
using Forge.Application.Abstractions;

namespace Forge.Infrastructure.Persistence;

/// <inheritdoc />
internal sealed class DatabaseSchema(ISqlExecutor sql, KnownColumns known) : IDatabaseSchema
{
    public async Task<bool> HasColumnAsync(string table, string column, CancellationToken cancellationToken)
    {
        var name = $"{table}.{column}";
        if (known.Present.ContainsKey(name))
        {
            return true;
        }

        var there = await sql.QuerySingleAsync(
                "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass($1::text) AND attname=$2::text AND NOT attisdropped)",
                [table, column],
                row => row.GetBoolean(0),
                cancellationToken)
            .ConfigureAwait(false);
        if (there)
        {
            known.Present[name] = true;
        }

        return there;
    }
}

/// <summary>The columns seen so far: databases only move forward, so a yes is remembered.</summary>
internal sealed class KnownColumns
{
    public ConcurrentDictionary<string, bool> Present { get; } = new(StringComparer.Ordinal);
}
