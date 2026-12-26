using System.Text.Json;
using Xunit.Sdk;

namespace Forge.IntegrationTests.Api.Contract;

/// <summary>
/// Every operation served by .NET must match <c>packages/api-contract/openapi.json</c> (the contract the frontend's
/// <c>schema.d.ts</c> is generated from): same path, method, operationId, status codes, and the same success schema
/// name, properties and required fields. The reverse holds too: .NET serves every contract operation, so an operation
/// added to the BFF alone fails here. Test-only probe endpoints are excluded by disabling their module.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ContractDiffTests(ApiDatabase database, ITestOutputHelper output)
{
    private static readonly string[] Methods = ["get", "post", "put", "patch", "delete"];

    private static JsonElement LoadContract() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contract", "openapi.json"))).RootElement;

    private async Task<JsonElement> LoadGeneratedAsync()
    {
        await using var factory = new ForgeApiFactory(database.RuntimeConnection, settings: new Dictionary<string, string>
        {
            ["Forge:Migration:Modules:Probe"] = "false",
        });
        using var client = factory.CreateApiClient();
        var generated = await client.GetStringAsync("/openapi/v1.json");
        if (Environment.GetEnvironmentVariable("FORGE_CONTRACT_OUT") is { Length: > 0 } output)
        {
            // packages/api-contract/scripts/sync-from-dotnet.mjs merges this into the contract.
            await File.WriteAllTextAsync(output, generated);
        }

        return JsonDocument.Parse(generated).RootElement.Clone();
    }

    /// <summary>Organisation and protection metadata the contract must carry exactly as the pipeline enforces it.</summary>
    private static readonly string[] SecurityMembers = ["tags", "security", "x-forge-access", "x-forge-exposure", "x-forge-scope", "x-forge-rate-limit"];

    private static string? Compact(string? json) =>
        json is null ? null : JsonSerializer.Serialize(JsonDocument.Parse(json).RootElement);

    /// <summary>The contract's answer shapes: one, or several under <c>oneOf</c>, of which .NET's document names only the last.</summary>
    private static string[] ContractSchemaRefs(JsonElement response)
    {
        if (SchemaRef(response) is { } single)
        {
            return [single];
        }

        return response.TryGetProperty("content", out var content) && content.TryGetProperty("application/json", out var json)
            && json.TryGetProperty("schema", out var schema) && schema.TryGetProperty("oneOf", out var shapes)
            ? shapes.EnumerateArray().Select(s => s.GetProperty("$ref").GetString()!.Split('/')[^1]).ToArray()
            : [];
    }

    private static string? SchemaRef(JsonElement response)
    {
        if (!response.TryGetProperty("content", out var content) || !content.TryGetProperty("application/json", out var json)
            || !json.TryGetProperty("schema", out var schema) || !schema.TryGetProperty("$ref", out var reference))
        {
            return null;
        }

        return reference.GetString()!.Split('/')[^1];
    }

    private static (string[] Properties, string[] Required) Shape(JsonElement document, string schemaName)
    {
        var schema = document.GetProperty("components").GetProperty("schemas").GetProperty(schemaName);
        var properties = schema.TryGetProperty("properties", out var p) ? p.EnumerateObject().Select(x => x.Name).Order().ToArray() : [];
        var required = schema.TryGetProperty("required", out var r) ? r.EnumerateArray().Select(x => x.GetString()!).Order().ToArray() : [];
        return (properties, required);
    }

    [Fact]
    public async Task Every_dotnet_operation_matches_the_contract()
    {
        var contract = LoadContract();
        var generated = await LoadGeneratedAsync();
        var failures = new List<string>();
        var served = 0;

        foreach (var path in generated.GetProperty("paths").EnumerateObject().Where(p => p.Name.StartsWith("/api/v1/", StringComparison.Ordinal)))
        {
            foreach (var method in Methods.Where(m => path.Value.TryGetProperty(m, out _)))
            {
                served++;
                var op = path.Value.GetProperty(method);
                var id = $"{method.ToUpperInvariant()} {path.Name}";
                if (!contract.GetProperty("paths").TryGetProperty(path.Name, out var contractPath) || !contractPath.TryGetProperty(method, out var contractOp))
                {
                    failures.Add($"{id}: not in packages/api-contract/openapi.json");
                    continue;
                }

                var operationId = op.TryGetProperty("operationId", out var oid) ? oid.GetString() : null;
                if (operationId != contractOp.GetProperty("operationId").GetString())
                {
                    failures.Add($"{id}: operationId {operationId} != {contractOp.GetProperty("operationId").GetString()}");
                }

                foreach (var member in SecurityMembers)
                {
                    var mineJson = op.TryGetProperty(member, out var m) ? m.GetRawText() : null;
                    var theirsJson = contractOp.TryGetProperty(member, out var t) ? t.GetRawText() : null;
                    if (Compact(mineJson) != Compact(theirsJson))
                    {
                        failures.Add($"{id}: {member} {Compact(mineJson) ?? "(none)"} != {Compact(theirsJson) ?? "(none)"}");
                    }
                }

                var contractCodes = contractOp.GetProperty("responses").EnumerateObject().Select(r => r.Name).ToHashSet();
                foreach (var response in op.GetProperty("responses").EnumerateObject())
                {
                    if (!contractCodes.Contains(response.Name))
                    {
                        failures.Add($"{id}: status {response.Name} not in contract");
                        continue;
                    }

                    if (!response.Name.StartsWith('2'))
                    {
                        continue;
                    }

                    var mine = SchemaRef(response.Value);
                    var theirs = ContractSchemaRefs(contractOp.GetProperty("responses").GetProperty(response.Name));
                    if (mine is null ? theirs.Length > 0 : !theirs.Contains(mine))
                    {
                        failures.Add($"{id} {response.Name}: schema {mine} != {string.Join(" or ", theirs)}");
                    }
                    else if (mine is not null)
                    {
                        var (props, req) = Shape(generated, mine);
                        var (cProps, cReq) = Shape(contract, mine);
                        if (!props.SequenceEqual(cProps) || !req.SequenceEqual(cReq))
                        {
                            failures.Add($"{id} {mine}: properties [{string.Join(',', props)}] required [{string.Join(',', req)}] != [{string.Join(',', cProps)}] [{string.Join(',', cReq)}]");
                        }
                    }
                }
            }
        }

        var generatedPaths = generated.GetProperty("paths");
        var contractOperations = contract.GetProperty("paths").EnumerateObject()
            .SelectMany(p => Methods.Where(m => p.Value.TryGetProperty(m, out _)).Select(m => (Path: p.Name, Method: m)))
            .ToList();
        output.WriteLine($"Contract coverage: {served}/{contractOperations.Count} operations served by .NET");
        failures.AddRange(contractOperations
            .Where(o => !generatedPaths.TryGetProperty(o.Path, out var path) || !path.TryGetProperty(o.Method, out _))
            .Select(o => $"{o.Method.ToUpperInvariant()} {o.Path}: in the contract but not served by .NET"));
        served.Should().BeGreaterThan(0);
        if (failures.Count > 0)
        {
            throw new XunitException("Contract drift:\n" + string.Join('\n', failures));
        }
    }
}
