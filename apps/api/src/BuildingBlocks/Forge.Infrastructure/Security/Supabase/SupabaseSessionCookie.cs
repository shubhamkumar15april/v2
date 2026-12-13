using System.Text;
using System.Text.Json.Nodes;
using Forge.Infrastructure.Crypto;
using Microsoft.AspNetCore.Http;

namespace Forge.Infrastructure.Security.Supabase;

/// <summary>
/// Reads and writes the Supabase Auth session cookie exactly as <c>@supabase/ssr</c> 0.12 does:
/// value <c>"base64-" + base64url(JSON session)</c>, stored as <c>{name}</c> or split into
/// <c>{name}.0</c>, <c>{name}.1</c>, … chunks of at most 3180 URI-encoded characters.
/// </summary>
public static class SupabaseSessionCookie
{
    public const int MaxChunkSize = 3180;
    private const string Base64Prefix = "base64-";

    /// <summary>All request cookies that belong to the session (name or name.N), as the BFF selects them.</summary>
    public static IReadOnlyList<KeyValuePair<string, string>> Collect(IRequestCookieCollection cookies, string name)
    {
        ArgumentNullException.ThrowIfNull(cookies);
        return cookies.Where(c => c.Key == name || c.Key.StartsWith(name + ".", StringComparison.Ordinal)).ToList();
    }

    /// <summary>Reassembles and decodes the session JSON; null when absent or undecodable.</summary>
    public static JsonObject? Read(IReadOnlyDictionary<string, string> cookies, string name)
    {
        ArgumentNullException.ThrowIfNull(cookies);
        string? combined;
        if (cookies.TryGetValue(name, out var single) && single.Length > 0)
        {
            combined = single;
        }
        else
        {
            var builder = new StringBuilder();
            for (var i = 0; cookies.TryGetValue($"{name}.{i}", out var chunk) && chunk.Length > 0; i++)
            {
                builder.Append(chunk);
            }

            combined = builder.Length > 0 ? builder.ToString() : null;
        }

        if (combined is null)
        {
            return null;
        }

        try
        {
            var json = combined.StartsWith(Base64Prefix, StringComparison.Ordinal)
                ? Encoding.UTF8.GetString(Base64Url.Decode(combined[Base64Prefix.Length..]))
                : Uri.UnescapeDataString(combined);
            return JsonNode.Parse(json) as JsonObject;
        }
        catch (Exception ex) when (ex is FormatException or System.Text.Json.JsonException or ArgumentException)
        {
            return null;
        }
    }

    /// <summary>
    /// Computes the cookies to set for a new session value, including deletions (empty value) of stale chunks.
    /// </summary>
    public static IReadOnlyList<(string Name, string Value)> Encode(JsonObject session, string name, IEnumerable<string> existingNames)
    {
        ArgumentNullException.ThrowIfNull(session);
        var value = Base64Prefix + Base64Url.Encode(Encoding.UTF8.GetBytes(session.ToJsonString()));
        var writes = new List<(string Name, string Value)>();
        if (value.Length <= MaxChunkSize)
        {
            writes.Add((name, value));
        }
        else
        {
            for (int offset = 0, index = 0; offset < value.Length; offset += MaxChunkSize, index++)
            {
                writes.Add(($"{name}.{index}", value.Substring(offset, Math.Min(MaxChunkSize, value.Length - offset))));
            }
        }

        var written = writes.Select(w => w.Name).ToHashSet(StringComparer.Ordinal);
        writes.AddRange(existingNames.Where(n => !written.Contains(n)).Distinct(StringComparer.Ordinal).Select(n => (n, string.Empty)));
        return writes;
    }

    /// <summary>Deletions for every session cookie (used when Supabase rejects the refresh token).</summary>
    public static IReadOnlyList<(string Name, string Value)> Clear(IEnumerable<string> existingNames) =>
        existingNames.Distinct(StringComparer.Ordinal).Select(n => (n, string.Empty)).ToList();
}
