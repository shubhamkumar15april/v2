using System.Text.Json;

namespace Forge.Domain.Tests;

/// <summary>Vectors produced by executing the TypeScript BFF (server/tests/vectors/generate-vectors.mjs).</summary>
internal static class ParityVectors
{
    private static readonly Lazy<JsonElement> Root = new(() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "vectors", "parity-vectors.json"))).RootElement);

    public static JsonElement Get(string path)
    {
        var current = Root.Value;
        foreach (var part in path.Split('.'))
        {
            current = current.GetProperty(part);
        }

        return current;
    }
}
