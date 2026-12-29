using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit.Sdk;

namespace Forge.IntegrationTests.Api.Contract;

/// <summary>
/// Compares a real API answer with <c>packages/api-contract/openapi.json</c>: status, field names, types, null and
/// nesting. The BFF's twin is <c>apps/web/tests/support/response-contract.ts</c>; keep the rules the same. It knows
/// the schema keywords the contract uses and refuses any other, so none is skipped in silence.
/// </summary>
public sealed class ResponseContract(JsonElement document)
{
    private static readonly HashSet<string> Known =
    [
        "$ref", "type", "required", "properties", "additionalProperties", "items", "oneOf", "enum", "pattern",
        "minimum", "maxLength", "maxItems", "format", "description", "default",
    ];

    private static readonly Lazy<ResponseContract> Loaded = new(() => new ResponseContract(
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contract", "openapi.json"))).RootElement));

    private readonly JsonElement _schemas = document.GetProperty("components").GetProperty("schemas");

    /// <summary>The error answers operations share by <c>$ref</c>.</summary>
    private readonly JsonElement _responses =
        document.GetProperty("components").TryGetProperty("responses", out var responses) ? responses : default;

    /// <summary>Templates with the fewest parameters first, so <c>/members/deletion-requests</c> wins over <c>/members/{id}</c>.</summary>
    private readonly (Regex Pattern, JsonElement Item)[] _paths = document.GetProperty("paths").EnumerateObject()
        .OrderBy(p => p.Name.Count(c => c == '{'))
        .Select(p => (new Regex("^" + Regex.Replace(p.Name, @"\{[^}]+\}", "[^/]+") + "$", RegexOptions.CultureInvariant), p.Value))
        .ToArray();

    public static ResponseContract Shared => Loaded.Value;

    /// <summary>
    /// What is wrong with an answer, one line per fault; empty when it matches. Errors are compared too; test probes and
    /// answers without a described body (downloads) are not.
    /// </summary>
    public IReadOnlyList<string> Faults(string method, string path, int status, string? mediaType, string body)
    {
        var name = method.ToLowerInvariant();
        var operation = _paths.Where(p => p.Pattern.IsMatch(path) && p.Item.TryGetProperty(name, out _))
            .Select(p => (JsonElement?)p.Item.GetProperty(name)).FirstOrDefault();
        if (operation is null)
        {
            return [];
        }

        if (!operation.Value.GetProperty("responses").TryGetProperty(status.ToString(CultureInfo.InvariantCulture), out var response))
        {
            return [$"status {status} is not in the contract"];
        }

        if (response.TryGetProperty("$ref", out var shared))
        {
            response = _responses.GetProperty(shared.GetString()!.Split('/')[^1]);
        }

        if (!response.TryGetProperty("content", out var content))
        {
            return [];
        }

        if (!content.TryGetProperty(mediaType ?? "none", out var media))
        {
            return [$"content type {mediaType ?? "none"} is not in the contract"];
        }

        if (!mediaType!.EndsWith("json", StringComparison.Ordinal))
        {
            return [];
        }

        var schema = media.GetProperty("schema");

        if (body.Length == 0)
        {
            return ["$: empty, the contract describes a body"];
        }

        var found = new List<string>();
        using var parsed = JsonDocument.Parse(body);
        Check(schema, parsed.RootElement, "$", found);
        return found;
    }

    private static string TypeOf(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Null => "null",
        JsonValueKind.Array => "array",
        JsonValueKind.Object => "object",
        JsonValueKind.String => "string",
        JsonValueKind.True or JsonValueKind.False => "boolean",
        _ => double.IsInteger(value.GetDouble()) ? "integer" : "number",
    };

    private void Check(JsonElement schema, JsonElement value, string at, List<string> found)
    {
        var unknown = schema.EnumerateObject().Select(p => p.Name).Where(k => !Known.Contains(k)).ToList();
        if (unknown.Count > 0)
        {
            throw new InvalidOperationException($"Teach ResponseContract.cs the schema keyword {string.Join(", ", unknown)} ({at}).");
        }

        if (schema.TryGetProperty("$ref", out var reference))
        {
            Check(_schemas.GetProperty(reference.GetString()!.Split('/')[^1]), value, at, found);
        }

        if (schema.TryGetProperty("oneOf", out var oneOf))
        {
            CheckOneOf(oneOf, value, at, found);
        }

        var type = TypeOf(value);
        if (schema.TryGetProperty("type", out var declared))
        {
            var allowed = declared.ValueKind == JsonValueKind.Array
                ? declared.EnumerateArray().Select(t => t.GetString()!).ToList()
                : [declared.GetString()!];
            if (!allowed.Contains(type) && !(type == "integer" && allowed.Contains("number")))
            {
                found.Add($"{at}: {type}, the contract says {string.Join(" or ", allowed)}");
                return;
            }
        }

        if (schema.TryGetProperty("enum", out var values) && !values.EnumerateArray().Any(v => JsonElement.DeepEquals(v, value)))
        {
            found.Add($"{at}: not one of the listed values");
        }

        switch (value.ValueKind)
        {
            case JsonValueKind.Number:
                CheckNumber(schema, value.GetDouble(), at, found);
                break;
            case JsonValueKind.String:
                CheckText(schema, value.GetString()!, at, found);
                break;
            case JsonValueKind.Array:
                CheckItems(schema, value, at, found);
                break;
            case JsonValueKind.Object:
                CheckProperties(schema, value, at, found);
                break;
        }
    }

    private void CheckOneOf(JsonElement oneOf, JsonElement value, string at, List<string> found)
    {
        var branches = oneOf.EnumerateArray().Select(branch =>
        {
            var faults = new List<string>();
            Check(branch, value, at, faults);
            var isNull = branch.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String && t.GetString() == "null";
            return (IsNull: isNull, Faults: faults);
        }).ToList();
        if (branches.Count(b => b.Faults.Count == 0) == 1)
        {
            return;
        }

        // For "null or a record", say what is wrong with the record.
        var records = branches.Where(b => !b.IsNull).ToList();
        found.AddRange(records is [{ Faults.Count: > 0 }]
            ? records[0].Faults
            : [$"{at}: {TypeOf(value)} does not match exactly one of its shapes"]);
    }

    private static void CheckNumber(JsonElement schema, double value, string at, List<string> found)
    {
        if (schema.TryGetProperty("minimum", out var minimum) && value < minimum.GetDouble())
        {
            found.Add($"{at}: below {minimum.GetRawText()}");
        }

        var format = schema.TryGetProperty("format", out var f) ? f.GetString() : null;
        var limit = format switch { "int32" => Math.Pow(2, 31), "int16" => Math.Pow(2, 15), _ => double.PositiveInfinity };
        if (value >= limit || value < -limit)
        {
            found.Add($"{at}: too large for {format}");
        }
    }

    private static void CheckText(JsonElement schema, string value, string at, List<string> found)
    {
        if (schema.TryGetProperty("pattern", out var pattern) && !Regex.IsMatch(value, pattern.GetString()!, RegexOptions.ECMAScript))
        {
            found.Add($"{at}: does not match its pattern");
        }

        if (schema.TryGetProperty("maxLength", out var longest) && value.EnumerateRunes().Count() > longest.GetInt32())
        {
            found.Add($"{at}: too long");
        }
    }

    private void CheckItems(JsonElement schema, JsonElement value, string at, List<string> found)
    {
        if (schema.TryGetProperty("maxItems", out var most) && value.GetArrayLength() > most.GetInt32())
        {
            found.Add($"{at}: too many items");
        }

        if (schema.TryGetProperty("items", out var items))
        {
            foreach (var (index, item) in value.EnumerateArray().Index())
            {
                Check(items, item, $"{at}[{index}]", found);
            }
        }
    }

    private void CheckProperties(JsonElement schema, JsonElement value, string at, List<string> found)
    {
        if (schema.TryGetProperty("required", out var required))
        {
            found.AddRange(required.EnumerateArray().Select(r => r.GetString()!)
                .Where(name => !value.TryGetProperty(name, out _)).Select(name => $"{at}.{name}: missing"));
        }

        var hasProperties = schema.TryGetProperty("properties", out var properties);
        var hasOthers = schema.TryGetProperty("additionalProperties", out var others);
        foreach (var entry in value.EnumerateObject())
        {
            if (hasProperties && properties.TryGetProperty(entry.Name, out var property))
            {
                Check(property, entry.Value, $"{at}.{entry.Name}", found);
            }
            else if (hasOthers && others.ValueKind == JsonValueKind.Object)
            {
                Check(others, entry.Value, $"{at}.{entry.Name}", found);
            }
            else if (hasOthers ? others.ValueKind == JsonValueKind.False : hasProperties)
            {
                // A field nobody wrote down is drift too: it may be one a role should not see.
                found.Add($"{at}.{entry.Name}: not in the contract");
            }
        }
    }
}

/// <summary>Fails the test that made the request when the answer does not match the contract.</summary>
internal sealed class ResponseContractHandler : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var response = await base.SendAsync(request, cancellationToken);
        await response.Content.LoadIntoBufferAsync(cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        var path = request.RequestUri!.AbsolutePath;
        var faults = ResponseContract.Shared.Faults(request.Method.Method, path, (int)response.StatusCode, response.Content.Headers.ContentType?.MediaType, body);
        return faults.Count == 0
            ? response
            : throw new XunitException($"{request.Method} {path} does not match openapi.json:\n{string.Join('\n', faults.Take(20))}");
    }
}
