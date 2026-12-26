using System.Text.Json;

namespace Forge.Modules.Workspaces.Application;

/// <summary>An existing GET operation whose answer becomes part of a page's read (page-includes.ts).</summary>
/// <param name="Key">The property its answer takes.</param>
/// <param name="Path">The route template under <c>/api/v1</c>; <c>{id}</c> takes the page's own id.</param>
/// <param name="Query">Fixed query parameters (clients cannot name routes or pass their own).</param>
/// <param name="Required">A required feed's error fails the whole response; the others fail soft.</param>
/// <param name="Id">The feed's record id, from the query or the page's own body; null leaves the feed out (null, not "unavailable").</param>
public sealed record PageFeed(
    string Key,
    string Path,
    IReadOnlyDictionary<string, string>? Query = null,
    bool Required = false,
    PageFeedId? Id = null);

/// <summary>Works out a feed's record id from the request's query parameters and the page's own body.</summary>
public delegate string? PageFeedId(Func<string, string?> query, JsonElement page);
