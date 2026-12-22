using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>
/// Runs each feed's own endpoint in-process, sequentially, on the caller's session and request scope (one database
/// connection), checking the feed's <see cref="ForgeAccess"/> against the caller's role first. Feed headers (ETag,
/// Location) stay on the sub-request. A feed whose module is not served by .NET (flag off) counts as failed, so the
/// <c>Workspaces</c> flag should flip only after every feed's module has.
/// </summary>
public sealed partial class WorkspaceComposer(EndpointDataSource endpoints, ICurrentSession currentSession, ILogger<WorkspaceComposer> logger)
{
    public async Task<(Dictionary<string, JsonElement?> Bodies, List<string> Unavailable)> ComposeAsync(
        HttpContext http, IReadOnlyList<WorkspaceFeed> feeds, string? id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(http);
        ArgumentNullException.ThrowIfNull(feeds);
        var role = currentSession.Require().Role;
        var bodies = new Dictionary<string, JsonElement?>(StringComparer.Ordinal);
        var unavailable = new List<string>();
        foreach (var feed in feeds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var endpoint = Find(feed.Path);
            var access = endpoint?.Metadata.GetMetadata<ForgeAccess>();
            if (access is not null && !Allowed(access, role))
            {
                if (feed.Required)
                {
                    throw Problem.Forbidden();
                }

                bodies[feed.Key] = null;
                continue;
            }

            try
            {
                if (endpoint?.RequestDelegate is null)
                {
                    throw new InvalidOperationException($"Workspace feed {feed.Key} points at GET {feed.Path}, which this API does not serve.");
                }

                bodies[feed.Key] = await RunAsync(http, endpoint, feed, id).ConfigureAwait(false);
            }
            catch (Exception ex) when (!feed.Required && ex is not OperationCanceledException)
            {
                LogFeedFailed(logger, feed.Key, ex);
                bodies[feed.Key] = null;
                unavailable.Add(feed.Key);
            }
        }

        return (bodies, unavailable);
    }

    private static bool Allowed(ForgeAccess access, string role) =>
        access.IsPublic || access.Roles is null || access.Roles.Contains(role, StringComparer.Ordinal);

    private RouteEndpoint? Find(string path)
    {
        var template = ApiPaths.Prefix + path;
        return endpoints.Endpoints.OfType<RouteEndpoint>().FirstOrDefault(e =>
            string.Equals(Normalize(e.RoutePattern.RawText), template, StringComparison.Ordinal)
            && e.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods.Contains(HttpMethods.Get, StringComparer.OrdinalIgnoreCase) == true);
    }

    private static string Normalize(string? raw)
    {
        var text = "/" + (raw ?? string.Empty).Trim('/');
        return text.Replace("//", "/", StringComparison.Ordinal);
    }

    private static async Task<JsonElement?> RunAsync(HttpContext http, RouteEndpoint endpoint, WorkspaceFeed feed, string? id)
    {
        var query = QueryString.Create(
            (feed.Query ?? new Dictionary<string, string>()).Select(p => new KeyValuePair<string, string?>(p.Key, p.Value.Replace("{id}", id, StringComparison.Ordinal))));
        using var body = new MemoryStream();
        var features = new FeatureCollection();
        features.Set<IHttpRequestFeature>(new HttpRequestFeature
        {
            Method = HttpMethods.Get,
            Scheme = http.Request.Scheme,
            Path = ApiPaths.Prefix + feed.Path.Replace("{id}", Uri.EscapeDataString(id ?? string.Empty), StringComparison.Ordinal),
            QueryString = query.Value ?? string.Empty,
            Headers = new HeaderDictionary(),
        });
        features.Set<IHttpResponseFeature>(new HttpResponseFeature());
        features.Set<IHttpResponseBodyFeature>(new StreamResponseBodyFeature(body));
        var sub = new DefaultHttpContext(features)
        {
            RequestServices = http.RequestServices,
            User = http.User,
            RequestAborted = http.RequestAborted,
        };
        sub.Request.Host = http.Request.Host;
        if (id is not null)
        {
            sub.Request.RouteValues["id"] = id;
        }

        sub.SetEndpoint(endpoint);
        await endpoint.RequestDelegate!(sub).ConfigureAwait(false);
        body.Position = 0;
        if (sub.Response.StatusCode >= 400)
        {
            throw Rethrow(sub.Response.StatusCode, body);
        }

        using var document = await JsonDocument.ParseAsync(body).ConfigureAwait(false);
        return document.RootElement.Clone();
    }

    /// <summary>A handler that answered with a problem body (rather than throwing) fails the feed with the same status and detail.</summary>
    private static ForgeProblemException Rethrow(int status, Stream body)
    {
        var code = ProblemCodes.InternalError;
        var detail = "Workspace feed failed.";
        try
        {
            using var document = JsonDocument.Parse(body);
            if (document.RootElement.TryGetProperty("type", out var type) && type.GetString() is { } uri)
            {
                code = uri[(uri.LastIndexOf('/') + 1)..];
            }

            if (document.RootElement.TryGetProperty("detail", out var d) && d.GetString() is { } text)
            {
                detail = text;
            }
        }
        catch (JsonException)
        {
            // Keep the generic detail.
        }

        return new ForgeProblemException(status, code, detail);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Workspace feed {Feed} failed")]
    private static partial void LogFeedFailed(ILogger logger, string feed, Exception exception);
}
