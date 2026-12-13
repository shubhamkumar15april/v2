using Forge.Modularity;

namespace Forge.Api.Modules;

/// <summary>Discovers modules and maps the enabled ones.</summary>
public static class ModuleRegistry
{
    public const string FlagSection = "Forge:Migration:Modules";

    /// <summary>Built-in modules in dependency order (see docs/migration/Api.md §6).</summary>
    public static IReadOnlyList<IForgeModule> BuiltIn { get; } =
    [
        new Forge.Modules.Health.HealthModule(),
    ];

    /// <summary>Registers the services of every built-in module (enabled or not, so flags can flip at runtime safely).</summary>
    public static IServiceCollection AddModuleServices(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        foreach (var module in BuiltIn)
        {
            module.AddServices(services);
        }

        return services;
    }

    public static bool IsEnabled(IConfiguration configuration, IForgeModule module)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        ArgumentNullException.ThrowIfNull(module);
        return configuration.GetValue<bool>($"{FlagSection}:{module.Name}");
    }

    /// <summary>
    /// Maps <c>/api/v1</c> endpoints for every enabled module (built-in plus any registered in DI as
    /// <see cref="IForgeModule"/>) and returns their names.
    /// </summary>
    public static IReadOnlyList<string> MapEnabledModules(this IEndpointRouteBuilder endpoints, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        var api = endpoints.MapGroup(ApiPaths.Prefix);
        var modules = BuiltIn.Concat(endpoints.ServiceProvider.GetServices<IForgeModule>());
        var enabled = new List<string>();
        foreach (var module in modules.Where(m => IsEnabled(configuration, m)))
        {
            module.MapEndpoints(api);
            enabled.Add(module.Name);
        }

        return enabled;
    }
}
