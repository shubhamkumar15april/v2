namespace Forge.Modularity;

/// <summary>
/// A migrated BFF feature module (one per <c>apps/web/src/server/features/*</c> file). Its endpoints are mapped only when
/// <c>Forge:Migration:Modules:{Name}</c> is true; otherwise the legacy Next.js BFF keeps serving those paths.
/// </summary>
public interface IForgeModule
{
    /// <summary>Stable module name used by the migration flag and docs/migration/MigrationTracker.md.</summary>
    string Name { get; }

    /// <summary>Registers the module's services (use cases, queries). Called once at startup.</summary>
    void AddServices(IServiceCollection services)
    {
    }

    /// <summary>Maps the module's endpoints under the <c>/api/v1</c> group.</summary>
    void MapEndpoints(RouteGroupBuilder api);
}
