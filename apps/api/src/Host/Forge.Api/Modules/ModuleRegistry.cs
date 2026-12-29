using Forge.Modularity;
using Forge.SharedKernel.Access;

namespace Forge.Api.Modules;

/// <summary>Discovers modules and maps the enabled ones.</summary>
public static class ModuleRegistry
{
    public const string FlagSection = "Forge:Migration:Modules";

    /// <summary>Built-in modules in dependency order (see docs/migration/api.md §6).</summary>
    public static IReadOnlyList<IForgeModule> BuiltIn { get; } =
    [
        new Forge.Modules.Health.HealthModule(),
        new Forge.Modules.Catalog.CatalogModule(),
        new Forge.Modules.Classes.ClassesModule(),
        new Forge.Modules.Leads.LeadsModule(),
        new Forge.Modules.Portal.PortalModule(),
        new Forge.Modules.Workspaces.WorkspacesModule(),
        new Forge.Modules.Biometrics.BiometricsModule(),
        new Forge.Modules.Integrations.IntegrationsModule(),
        new Forge.Modules.Media.MediaModule(),
        new Forge.Modules.Operations.OperationsModule(),
        new Forge.Modules.Reports.ReportsModule(),
        new Forge.Modules.Memberships.MembershipsModule(),
        new Forge.Modules.Billing.BillingModule(),
        new Forge.Modules.Identity.IdentityModule(),
        new Forge.Modules.Organization.OrganizationModule(),
        new Forge.Modules.Members.MembersModule(),
        new Forge.Modules.Privacy.PrivacyModule(),
        new Forge.Modules.CsvImport.CsvImportModule(),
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

    /// <summary>The permission of an endpoint, found by the operation it serves.</summary>
    private static string? PermissionOf(EndpointBuilder endpoint)
    {
        if (endpoint is not RouteEndpointBuilder route)
        {
            return null;
        }

        var path = ("/" + (route.RoutePattern.RawText ?? string.Empty).Trim('/')).Replace("//", "/", StringComparison.Ordinal);
        path = path.StartsWith(ApiPaths.Prefix + "/", StringComparison.Ordinal) ? path[ApiPaths.Prefix.Length..] : path;
        return endpoint.Metadata.OfType<IHttpMethodMetadata>().LastOrDefault()?.HttpMethods is [var method]
            ? PermissionCatalogue.ForOperation($"{method} {path}")
            : null;
    }

    /// <summary>
    /// Maps <c>/api/v1</c> endpoints for every enabled module (built-in plus any registered in DI as
    /// <see cref="IForgeModule"/>) and returns their names.
    /// </summary>
    public static IReadOnlyList<string> MapEnabledModules(this IEndpointRouteBuilder endpoints, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        var api = endpoints.MapGroup(ApiPaths.Prefix);
        Forge.Modules.Workspaces.WorkspacesModule.AddPageIncludes(api);

        // Deny by default: an endpoint mapped without .WithForgeAccess(...) gets ForgeAccess.Deny (session required,
        // no role passes). ModuleAccessTests fails the build when any endpoint relies on it.
        ((IEndpointConventionBuilder)api).Finally(endpoint =>
        {
            if (PermissionOf(endpoint) is { } permission)
            {
                endpoint.Metadata.Add(new OperationAccess(permission));
            }

            if (!endpoint.Metadata.OfType<ForgeAccess>().Any())
            {
                endpoint.Metadata.Add(ForgeAccess.Deny);
                endpoint.Metadata.Add(new Microsoft.AspNetCore.Authorization.AuthorizeAttribute(Policies.Deny));
            }
        });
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
