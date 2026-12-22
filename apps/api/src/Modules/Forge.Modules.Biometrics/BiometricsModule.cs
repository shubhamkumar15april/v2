using Forge.Modularity;
using Forge.Modules.Biometrics.Application;
using Forge.Modules.Biometrics.Endpoints;
using Forge.Modules.Biometrics.Infrastructure;

namespace Forge.Modules.Biometrics;

/// <summary>
/// Port of apps/web/src/server/features/biometrics.ts: the TimeWatch iDMS connector, devices, member mappings and
/// punch review (17 operations). Enabled by <c>Forge:Migration:Modules:Biometrics</c>.
/// </summary>
public sealed class BiometricsModule : IForgeModule
{
    public string Name => "Biometrics";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IBiometricStore, BiometricStore>();
        services.AddScoped<BiometricSupport>();
        services.AddScoped<BiometricConnectors>();
        services.AddScoped<BiometricDevices>();
        services.AddScoped<BiometricMappings>();
        services.AddScoped<BiometricPunches>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        BiometricEndpoints.Map(api);
    }
}
