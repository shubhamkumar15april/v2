namespace Forge.SharedKernel.Identity;

/// <summary>The API key behind a request made by a program instead of a signed-in person (<c>ApiKeyGrant</c> in domain/access.ts).</summary>
public sealed record ApiKeyGrant(string Id, string Name, IReadOnlyList<string> Scopes, int RequestsPerMinute, int RequestsPerDay, int RequestsToday)
{
    /// <summary>Starts the user id of a key's requests, so its writes and audit rows name the key.</summary>
    public const string UserPrefix = "api-key:";
}
