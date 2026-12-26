using System.Text.Json.Nodes;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace Forge.Api.Hosting;

/// <summary>
/// Documents the <c>include</c> list of the page reads, from the same table the filter uses: the query parameter, and
/// <c>included</c> on the answer. The endpoints themselves know nothing about it.
/// </summary>
internal static class OpenApiPageIncludeTransformer
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(document);
        var schemas = document.Components?.Schemas;
        foreach (var (path, page) in PageIncludes.ByPath)
        {
            if (schemas is null || Get(document, path) is not { } operation || AnswerOf(operation) is not { } answer
                || !schemas.TryGetValue(answer, out var found) || found is not OpenApiSchema own)
            {
                continue;
            }

            operation.Parameters ??= [];
            operation.Parameters.Add(new OpenApiParameter
            {
                Name = "include",
                In = ParameterLocation.Query,
                Description = "What else the page needs, separated by commas; each part is subject to its own role rule and comes back in `included`.",
                Style = ParameterStyle.Form,
                Explode = false,
                Schema = new OpenApiSchema
                {
                    Type = JsonSchemaType.Array,
                    Items = new OpenApiSchema { Type = JsonSchemaType.String, Enum = [.. page.Feeds.Select(feed => (JsonNode)feed.Key)] },
                },
            });
            foreach (var name in page.Accepts)
            {
                operation.Parameters.Add(new OpenApiParameter
                {
                    Name = name,
                    In = ParameterLocation.Query,
                    Description = "Used by the included parts.",
                    Schema = new OpenApiSchema { Type = JsonSchemaType.String },
                });
            }

            var parts = new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            foreach (var feed in page.Feeds)
            {
                var shape = Get(document, feed.Path) is { } source ? AnswerOf(source) : null;
                parts[feed.Key] = shape is null
                    ? new OpenApiSchema()
                    : new OpenApiSchema { OneOf = [new OpenApiSchema { Type = JsonSchemaType.Null }, new OpenApiSchemaReference(shape, document)] };
            }

            parts["unavailable"] = new OpenApiSchema { Type = JsonSchemaType.Array, Items = new OpenApiSchema { Type = JsonSchemaType.String } };
            schemas[page.SchemaName] = new OpenApiSchema
            {
                Type = JsonSchemaType.Object,
                Properties = parts,
                Required = new HashSet<string>(StringComparer.Ordinal) { "unavailable" },
            };
            own.Properties ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            own.Properties["included"] = new OpenApiSchemaReference(page.SchemaName, document);
        }

        return Task.CompletedTask;
    }

    private static OpenApiOperation? Get(OpenApiDocument document, string path) =>
        document.Paths.TryGetValue(ApiPaths.Prefix + path, out var item) ? item.Operations?[HttpMethod.Get] : null;

    private static string? AnswerOf(OpenApiOperation operation) =>
        operation.Responses is { } responses && responses.TryGetValue("200", out var ok)
        && ok.Content is { } content && content.TryGetValue("application/json", out var json)
        && json.Schema is OpenApiSchemaReference reference
            ? reference.Reference.Id
            : null;
}
