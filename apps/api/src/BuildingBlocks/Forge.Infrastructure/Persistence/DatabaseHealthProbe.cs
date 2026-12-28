using Forge.Application.Abstractions;
using Forge.Infrastructure.Persistence.Baseline;

namespace Forge.Infrastructure.Persistence;

/// <summary>Reads the version the newest applied migration left on the schema (platform/schema-version.ts).</summary>
internal sealed class DatabaseHealthProbe(ISqlExecutor sql) : IDatabaseHealthProbe
{
    public async Task<bool> SchemaIsCurrentAsync(CancellationToken cancellationToken)
    {
        var version = await sql.QuerySingleAsync(
            @"SELECT substring(obj_description(to_regnamespace('forge')::oid,'pg_namespace') FROM '^schema version (\d{14})$')",
            [],
            row => row.IsDBNull(0) ? string.Empty : row.GetString(0),
            cancellationToken).ConfigureAwait(false);
        return string.CompareOrdinal(version, BaselineScripts.NewestVersion) >= 0;
    }
}
