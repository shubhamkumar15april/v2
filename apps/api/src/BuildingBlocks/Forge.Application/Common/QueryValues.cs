namespace Forge.Application.Common;

/// <summary>
/// The request's query string as <c>URLSearchParams</c> sees it: <see cref="Get"/> returns the first value of a key.
/// Lets use cases validate query parameters without depending on ASP.NET Core.
/// </summary>
public sealed class QueryValues(IReadOnlyDictionary<string, string?> values)
{
    public static QueryValues Empty { get; } = new(new Dictionary<string, string?>());

    public IEnumerable<string> Keys => values.Keys;

    public string? Get(string key) => values.TryGetValue(key, out var value) ? value : null;

    /// <summary><c>queryKeys()</c>: 400 for any parameter outside <paramref name="allowed"/>.</summary>
    public void Allow(params string[] allowed) => Input.QueryKeys(Keys, allowed);
}
