using Microsoft.Extensions.DependencyInjection;

namespace Forge.Application;

public static class DependencyInjection
{
    /// <summary>Registers application use cases and validators.</summary>
    public static IServiceCollection AddForgeApplication(this IServiceCollection services)
    {
        return services;
    }
}
