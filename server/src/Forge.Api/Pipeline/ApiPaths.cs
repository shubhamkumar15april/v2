namespace Forge.Api.Pipeline;

/// <summary>Route constants shared by the pipeline and modules (api/paths.ts).</summary>
public static class ApiPaths
{
    public const string Prefix = "/api/v1";

    public static bool IsApi(PathString path) => path.StartsWithSegments(Prefix, StringComparison.Ordinal);
}
