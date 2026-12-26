namespace Forge.Modularity;

/// <summary>
/// Endpoint metadata: the operation is part of the public API, for API keys with <paramref name="Scope"/> (null: any
/// key). Everything without it is internal and refuses keys. Same as <c>publicApi</c> on a BFF route.
/// </summary>
public sealed record PublicApi(string? Scope);

/// <summary>
/// Scopes a key can be given, with what they allow (<c>publicScopes</c> in api/public-api.ts). Empty until the owner
/// approves the first operations.
/// </summary>
public sealed record PublicApiScopes(IReadOnlyDictionary<string, string> All)
{
    public static readonly PublicApiScopes Published = new(new Dictionary<string, string>(StringComparer.Ordinal));
}

public static class PublicApiEndpointExtensions
{
    /// <summary>Opens the operation to API keys. Needs the same mark on the BFF route and in the contract.</summary>
    public static TBuilder WithPublicApi<TBuilder>(this TBuilder builder, string? scope)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new PublicApi(scope));
}
