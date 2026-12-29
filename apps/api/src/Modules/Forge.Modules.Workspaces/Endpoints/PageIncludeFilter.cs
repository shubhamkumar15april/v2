using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.Options;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>
/// One request opens a page (page-includes.ts). A page's own read takes an <c>include</c> list of what else the page
/// shows and answers with its usual body plus <c>included</c>. The names are a fixed list per operation, each part keeps
/// its own role rule, and a part that is refused or fails is null without failing the page.
/// </summary>
internal static class PageIncludeFilter
{
    private const string Parameter = "include";

    /// <summary>Adds <c>include</c> to the group's page reads, whichever module maps them.</summary>
    public static void AddTo(RouteGroupBuilder api) =>
        ((IEndpointConventionBuilder)api).Add(endpoint =>
        {
            if (endpoint is RouteEndpointBuilder route
                && route.Metadata.OfType<IHttpMethodMetadata>().Any(m => m.HttpMethods.Contains(HttpMethods.Get, StringComparer.OrdinalIgnoreCase))
                && PageIncludes.ByPath.TryGetValue(PageComposer.TemplateOf(route.RoutePattern), out var page))
            {
                route.FilterFactories.Add((_, next) => invocation => InvokeAsync(page, invocation, next));
            }
        });

    private static async ValueTask<object?> InvokeAsync(PageInclude page, EndpointFilterInvocationContext invocation, EndpointFilterDelegate next)
    {
        var http = invocation.HttpContext;
        var query = http.Request.Query;
        if (!query.TryGetValue(Parameter, out var lists))
        {
            return await next(invocation).ConfigureAwait(false);
        }

        var names = string.Join(',', lists.ToArray()).Split(',');
        if (names.Any(name => page.Feeds.All(feed => feed.Key != name)))
        {
            throw new ForgeProblemException(StatusCodes.Status400BadRequest, ProblemCodes.ValidationError, "Invalid include.");
        }

        // The page's own operation checks its query itself and must not see what is meant for the parts.
        http.Request.QueryString = QueryString.Create(query.Where(q => q.Key != Parameter && !page.Accepts.Contains(q.Key, StringComparer.Ordinal)));
        var answer = await next(invocation).ConfigureAwait(false);
        if (answer is not IValueHttpResult { Value: { } value } || answer is IStatusCodeHttpResult { StatusCode: not (null or StatusCodes.Status200OK) }
            || http.RequestServices.GetRequiredService<ICurrentSession>().Session is null or { MustChangePassword: true } or { NeedsTwoStepSetup: true })
        {
            return answer;
        }

        var json = http.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
        var own = JsonSerializer.SerializeToElement(value, value.GetType(), json);
        var composer = http.RequestServices.GetRequiredService<PageComposer>();
        PageFeed[] asked = [.. page.Feeds.Where(feed => names.Contains(feed.Key, StringComparer.Ordinal))];
        var id = http.Request.RouteValues["id"] as string;
        string? Asked(string name) => query[name].FirstOrDefault();
        if (page.InParts)
        {
            return new PageInParts(own, composer.ReadAsync(http, asked, id, Asked, own, http.RequestAborted), json);
        }

        var (parts, unavailable) = await composer.ComposeAsync(http, asked, id, Asked, own, http.RequestAborted).ConfigureAwait(false);
        var included = new JsonObject();
        foreach (var (key, part) in parts)
        {
            included[key] = part is { } element ? JsonSerializer.SerializeToNode(element, json) : null;
        }

        included["unavailable"] = new JsonArray([.. unavailable.Select(name => JsonValue.Create(name))]);
        var body = JsonObject.Create(own) ?? [];
        body["included"] = included;
        return TypedResults.Json(body, json);
    }
}
