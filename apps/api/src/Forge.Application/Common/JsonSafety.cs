using System.Text.Json;

namespace Forge.Application.Common;

/// <summary>
/// The JSON hardening rules of <c>json()</c> in api/input.ts: no <c>__proto__</c>/<c>prototype</c>/<c>constructor</c>
/// keys, no NUL in keys or strings, depth ≤ 16 and ≤ 2,500 nodes.
/// </summary>
public static class JsonSafety
{
    public const int MaxDepth = 16;
    public const int MaxNodes = 2500;

    private static readonly HashSet<string> DisallowedKeys = new(StringComparer.Ordinal) { "__proto__", "prototype", "constructor" };

    /// <summary>True when keys and strings are acceptable (prototype-pollution and NUL checks).</summary>
    public static bool IsSafe(JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    if (DisallowedKeys.Contains(property.Name) || property.Name.Contains('\0', StringComparison.Ordinal) || !IsSafe(property.Value))
                    {
                        return false;
                    }
                }

                return true;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    if (!IsSafe(item))
                    {
                        return false;
                    }
                }

                return true;
            case JsonValueKind.String:
                return !JsonStrings.Read(element).Contains('\0', StringComparison.Ordinal);
            default:
                return true;
        }
    }

    /// <summary><c>checkJsonComplexity()</c>: counts every node and its depth.</summary>
    public static bool WithinComplexity(JsonElement root)
    {
        var nodes = 0;
        var stack = new Stack<(JsonElement Value, int Depth)>();
        stack.Push((root, 0));
        while (stack.Count > 0)
        {
            var (value, depth) = stack.Pop();
            nodes += 1;
            if (nodes > MaxNodes || depth > MaxDepth)
            {
                return false;
            }

            if (value.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in value.EnumerateArray())
                {
                    stack.Push((item, depth + 1));
                }
            }
            else if (value.ValueKind == JsonValueKind.Object)
            {
                foreach (var property in value.EnumerateObject())
                {
                    stack.Push((property.Value, depth + 1));
                }
            }
        }

        return true;
    }
}
