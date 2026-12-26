using System.Text.Json;
using System.Text.RegularExpressions;

namespace Forge.IntegrationTests.Api.Contract;

/// <summary>One operation of <c>packages/api-contract/openapi.json</c>; <see cref="Policy"/> is <c>public</c>, <c>session</c> or a role group.</summary>
public sealed record ContractOperation(string Method, string Path, string Policy, IReadOnlyList<string> Roles)
{
    public string Id => $"{Method} {Path}";

    public bool IsWrite => Method != "GET";

    /// <summary>The path with every parameter replaced.</summary>
    public string PathWith(string value) => ContractOperations.Parameters().Replace(Path, value);
}

/// <summary>The contract as test data, so a new operation is covered without editing a test.</summary>
public static partial class ContractOperations
{
    private static readonly string[] Methods = ["get", "post", "put", "patch", "delete"];

    public static JsonElement ReadJson(string file) =>
        JsonDocument.Parse(File.ReadAllText(System.IO.Path.Combine(AppContext.BaseDirectory, "contract", file))).RootElement;

    public static IReadOnlyList<ContractOperation> All()
    {
        var operations = new List<ContractOperation>();
        foreach (var path in ReadJson("openapi.json").GetProperty("paths").EnumerateObject())
        {
            foreach (var method in Methods.Where(m => path.Value.TryGetProperty(m, out _)))
            {
                var access = path.Value.GetProperty(method).GetProperty("x-forge-access");
                var group = access.ValueKind == JsonValueKind.Object;
                operations.Add(new ContractOperation(
                    method.ToUpperInvariant(),
                    path.Name["/api/v1".Length..],
                    group ? access.GetProperty("policy").GetString()! : access.GetString()!,
                    group ? [.. access.GetProperty("roles").EnumerateArray().Select(r => r.GetString()!)] : []));
            }
        }

        return operations;
    }

    [GeneratedRegex(@"\{[^}]+\}")]
    internal static partial Regex Parameters();
}
