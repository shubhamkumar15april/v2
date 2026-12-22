using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Forge.Modules.Media.Application;

namespace Forge.Modules.Media.Infrastructure;

/// <summary>
/// Bunny Stream management API over the named client <see cref="HttpClientName"/> (fixed host
/// <c>video.bunnycdn.com</c>, so no user-configured URL is ever fetched). Network failures and non-success
/// answers become <see cref="BunnyStreamException"/> without the API key in the message.
/// </summary>
internal sealed class BunnyStreamClient(IHttpClientFactory httpClientFactory) : IBunnyStreamApi
{
    public const string HttpClientName = "forge-bunny-stream";

    public static readonly Uri BaseAddress = new("https://video.bunnycdn.com/");

    public async Task<string> CreateCollectionAsync(string libraryId, string apiKey, string name, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(HttpMethod.Post, $"library/{Uri.EscapeDataString(libraryId)}/collections", apiKey, new { name }, cancellationToken)
            .ConfigureAwait(false);
        return await GuidAsync(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<string> CreateVideoAsync(string libraryId, string apiKey, string title, string? collectionId, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(
            HttpMethod.Post, $"library/{Uri.EscapeDataString(libraryId)}/videos", apiKey, new { title, collectionId }, cancellationToken).ConfigureAwait(false);
        return await GuidAsync(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<BunnyVideo?> GetVideoAsync(string libraryId, string apiKey, string videoId, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(
            HttpMethod.Get, $"library/{Uri.EscapeDataString(libraryId)}/videos/{Uri.EscapeDataString(videoId)}", apiKey, null, cancellationToken, allowNotFound: true)
            .ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        using var document = await ReadAsync(response, cancellationToken).ConfigureAwait(false);
        var root = document.RootElement;
        return new BunnyVideo(
            String(root, "guid") ?? videoId,
            root.TryGetProperty("status", out var status) && status.TryGetInt32(out var code) ? code : 2,
            root.TryGetProperty("length", out var length) && length.TryGetInt32(out var seconds) ? seconds : null,
            String(root, "thumbnailFileName"));
    }

    public async Task DeleteVideoAsync(string libraryId, string apiKey, string videoId, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(
            HttpMethod.Delete, $"library/{Uri.EscapeDataString(libraryId)}/videos/{Uri.EscapeDataString(videoId)}", apiKey, null, cancellationToken, allowNotFound: true)
            .ConfigureAwait(false);
    }

    private async Task<HttpResponseMessage> SendAsync(
        HttpMethod method, string path, string apiKey, object? body, CancellationToken cancellationToken, bool allowNotFound = false)
    {
        using var request = new HttpRequestMessage(method, new Uri(BaseAddress, path));
        request.Headers.TryAddWithoutValidation("AccessKey", apiKey);
        request.Headers.Accept.ParseAdd("application/json");
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        HttpResponseMessage response;
        try
        {
            response = await httpClientFactory.CreateClient(HttpClientName).SendAsync(request, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new BunnyStreamException($"Bunny Stream request failed ({method} {path}).", ex);
        }

        if (response.IsSuccessStatusCode || allowNotFound && response.StatusCode == HttpStatusCode.NotFound)
        {
            return response;
        }

        var code = (int)response.StatusCode;
        response.Dispose();
        throw new BunnyStreamException($"Bunny Stream answered HTTP {code} ({method} {path}).");
    }

    private static async Task<string> GuidAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        using var document = await ReadAsync(response, cancellationToken).ConfigureAwait(false);
        return String(document.RootElement, "guid") is { Length: > 0 and <= 64 } guid
            ? guid
            : throw new BunnyStreamException("Bunny Stream response had no guid.");
    }

    private static async Task<JsonDocument> ReadAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        try
        {
            var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
            await using (stream.ConfigureAwait(false))
            {
                var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken).ConfigureAwait(false);
                return document.RootElement.ValueKind == JsonValueKind.Object
                    ? document
                    : throw new BunnyStreamException("Bunny Stream response was not a JSON object.");
            }
        }
        catch (JsonException ex)
        {
            throw new BunnyStreamException("Bunny Stream response was not JSON.", ex);
        }
    }

    private static string? String(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
