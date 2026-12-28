namespace Forge.Application.Abstractions;

/// <summary>Proves database connectivity with one trivial query.</summary>
public interface IDatabaseHealthProbe
{
    /// <summary>
    /// Throws when the database cannot be reached. True when it has every migration this build knows (schema-version.ts).
    /// </summary>
    Task<bool> SchemaIsCurrentAsync(CancellationToken cancellationToken);
}
