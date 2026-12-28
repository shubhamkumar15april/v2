using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>One included part of a page: its body, or null when the caller may not read it or it failed.</summary>
public sealed record PagePart(string Key, JsonElement? Body, bool Failed);

/// <summary>
/// A page's answer whose included parts are sent as soon as each is read (page-stream.ts). It is ordinary JSON with a
/// line break after the page's own fields and after every part, so a client can read it line by line or wait for all of it.
/// </summary>
internal sealed class PageInParts(JsonElement page, IAsyncEnumerable<PagePart> parts, JsonSerializerOptions json) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        var gone = httpContext.RequestAborted;
        httpContext.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
        httpContext.Response.ContentType = "application/json; charset=utf-8";
        await SendAsync($"{JsonSerializer.Serialize(page, json)[..^1]},\"included\":{{\n").ConfigureAwait(false);
        var unavailable = new List<string>();
        await foreach (var part in parts.WithCancellation(gone).ConfigureAwait(false))
        {
            if (part.Failed)
            {
                unavailable.Add(part.Key);
            }

            var body = part.Body is { } element ? JsonSerializer.Serialize(element, json) : "null";
            await SendAsync($"{JsonSerializer.Serialize(part.Key, json)}:{body},\n").ConfigureAwait(false);
        }

        await SendAsync($"\"unavailable\":{JsonSerializer.Serialize(unavailable, json)}}}}}").ConfigureAwait(false);

        async Task SendAsync(string text)
        {
            await httpContext.Response.Body.WriteAsync(Encoding.UTF8.GetBytes(text), gone).ConfigureAwait(false);
            await httpContext.Response.Body.FlushAsync(gone).ConfigureAwait(false);
        }
    }
}
