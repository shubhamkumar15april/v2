using System.Runtime.CompilerServices;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>
/// Runs each feed's own endpoint in-process, sequentially, on the caller's session and request scope (one database
/// connection), checking the feed's <see cref="ForgeAccess"/> against the caller's role first. Feed headers (ETag,
/// Location) stay on the sub-request. A feed whose module is not served by .NET (flag off) counts as failed, and
/// the web then reads that part on its own.
/// </summary>
public sealed partial class PageComposer(EndpointDataSource endpoints, ICurrentSession currentSession, ILogger<PageComposer> logger)
{
    public async Task<(Dictionary<string, JsonElement?> Bodies, List<string> Unavailable)> ComposeAsync(
        HttpContext http, IReadOnlyList<PageFeed> feeds, string? id, Func<string, string?> query, JsonElement page, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(http);
        ArgumentNullException.ThrowIfNull(feeds);
        ArgumentNullException.ThrowIfNull(query);
        var bodies = new Dictionary<string, JsonElement?>(StringComparer.Ordinal);
        var unavailable = new List<string>();
        await foreach (var part in ReadAsync(http, feeds, id, query, page, cancellationToken).ConfigureAwait(false))
        {
            bodies[part.Key] = part.Body;
            if (part.Failed)
            {
                unavailable.Add(part.Key);
            }
        }

        return (bodies, unavailable);
    }

    /// <summary>The parts one after the other, each as soon as it is read.</summary>
    internal async IAsyncEnumerable<PagePart> ReadAsync(
        HttpContext http, IReadOnlyList<PageFeed> feeds, string? id, Func<string, string?> query, JsonElement page,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        foreach (var feed in feeds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var feedId = feed.Id is null ? id : feed.Id(query, page);
            if (feed.Id is not null && feedId is null)
            {
                yield return new PagePart(feed.Key, null, Failed: false);
                continue;
            }

            var endpoint = Find(feed.Path);
            var access = endpoint?.Metadata.GetMetadata<ForgeAccess>();
            if (access is not null && !Allowed(endpoint!, access, session))
            {
                if (feed.Required)
                {
                    throw Problem.Forbidden();
                }

                yield return new PagePart(feed.Key, null, Failed: false);
                continue;
            }

            JsonElement? body = null;
            var failed = false;
            try
            {
                if (endpoint?.RequestDelegate is null)
                {
                    throw new InvalidOperationException($"Page feed {feed.Key} points at GET {feed.Path}, which this API does not serve.");
                }

                body = await RunAsync(http, endpoint, feed, feedId).ConfigureAwait(false);
            }
            catch (Exception ex) when (!feed.Required && ex is not OperationCanceledException)
            {
                LogFeedFailed(logger, feed.Key, ex);
                failed = true;
            }

            yield return new PagePart(feed.Key, body, failed);
        }
    }

    /// <summary>Whether the caller could read the feed on its own. An API key reads only what is part of the public API.</summary>
    private static bool Allowed(RouteEndpoint endpoint, ForgeAccess access, AuthenticatedSession session)
    {
        if (session.ApiKey is { } key)
        {
            return endpoint.Metadata.GetMetadata<PublicApi>() is { } open && (open.Scope is null || key.Scopes.Contains(open.Scope));
        }

        return access.IsPublic || (!access.IsApiKey && (access.Roles is null || access.Roles.Contains(session.Role, StringComparer.Ordinal)));
    }

    private RouteEndpoint? Find(string path)
    {
        return endpoints.Endpoints.OfType<RouteEndpoint>().FirstOrDefault(e =>
            string.Equals(TemplateOf(e.RoutePattern), path, StringComparison.Ordinal)
            && e.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods.Contains(HttpMethods.Get, StringComparer.OrdinalIgnoreCase) == true);
    }

    /// <summary>The route as the contract writes it, without <c>/api/v1</c>.</summary>
    internal static string TemplateOf(RoutePattern pattern)
    {
        var text = ("/" + (pattern.RawText ?? string.Empty).Trim('/')).Replace("//", "/", StringComparison.Ordinal);
        return text.StartsWith(ApiPaths.Prefix + "/", StringComparison.Ordinal) ? text[ApiPaths.Prefix.Length..] : text;
    }

    private static async Task<JsonElement?> RunAsync(HttpContext http, RouteEndpoint endpoint, PageFeed feed, string? id)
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
        var detail = "Page feed failed.";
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

    [LoggerMessage(Level = LogLevel.Warning, Message = "Page feed {Feed} failed")]
    private static partial void LogFeedFailed(ILogger logger, string feed, Exception exception);
}
