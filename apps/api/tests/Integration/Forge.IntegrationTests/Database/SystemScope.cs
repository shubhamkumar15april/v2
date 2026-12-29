using Forge.Application.Abstractions;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Database;

/// <summary>Services called directly, without a request to name whose data they may see: the scope the worker's jobs have.</summary>
internal static class SystemScope
{
    public static async Task<AsyncServiceScope> CreateSystemScopeAsync(this IServiceProvider services)
    {
        var scope = services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<IDataScope>().LimitToAsync(DataScope.System, CancellationToken.None);
        return scope;
    }
}
