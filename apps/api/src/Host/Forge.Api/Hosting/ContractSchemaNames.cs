using System.Text.Json.Serialization.Metadata;
using Forge.Modules.Health;
using Microsoft.AspNetCore.OpenApi;

namespace Forge.Api.Hosting;

/// <summary>
/// Maps .NET DTO types to the schema names used by <c>packages/api-contract/openapi.json</c>, so the generated document and the
/// frontend's generated <c>schema.d.ts</c> keep the same component names. Add an entry for every response/request
/// DTO a migrated module exposes.
/// </summary>
public static class ContractSchemaNames
{
    private static readonly Dictionary<Type, string> Names = new()
    {
        [typeof(HealthStatus)] = "HealthStatusDto",
    };

    public static string? For(JsonTypeInfo typeInfo)
    {
        ArgumentNullException.ThrowIfNull(typeInfo);
        return Names.TryGetValue(typeInfo.Type, out var name) ? name : OpenApiOptions.CreateDefaultSchemaReferenceId(typeInfo);
    }
}
