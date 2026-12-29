using System.Text;
using System.Text.Json;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modularity;

/// <summary>
/// Request-body reader equivalent to <c>json()</c> in api/input.ts: Content-Type must be JSON (415), the body is
/// bounded (413 at 256 KB by default), must be valid UTF-8 and JSON (400 "Malformed JSON body."), must pass the
/// prototype/NUL/complexity rules, and must be an object (422).
/// </summary>
public static class JsonBody
{
    public const int DefaultMaxBytes = 262_144;

    private static readonly JsonDocumentOptions Options = new() { MaxDepth = 256, AllowTrailingCommas = false, CommentHandling = JsonCommentHandling.Disallow };

    /// <summary><c>jsonOrEmpty()</c>: for an operation whose body is optional; without one it is an empty object.</summary>
    public static Task<JsonElement> ReadOrEmptyAsync(HttpRequest request, CancellationToken cancellationToken) =>
        ReadAsync(request, DefaultMaxBytes, optional: true, cancellationToken);

    public static Task<JsonElement> ReadAsync(HttpRequest request, int maxBytes = DefaultMaxBytes, CancellationToken cancellationToken = default) =>
        ReadAsync(request, maxBytes, optional: false, cancellationToken);

    private static async Task<JsonElement> ReadAsync(HttpRequest request, int maxBytes, bool optional, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var mediaType = (request.ContentType ?? string.Empty).Split(';')[0].Trim();
        var json = mediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase);
        if (mediaType.Length > 0 && !json)
        {
            throw UnsupportedMediaType();
        }

        var tooLarge = new ForgeProblemException(413, "payload-too-large", $"Request exceeds {maxBytes / 1024} KB limit.");
        if (request.ContentLength > maxBytes)
        {
            throw tooLarge;
        }

        string raw;
        using (var buffer = new MemoryStream())
        {
            var chunk = new byte[16 * 1024];
            int read;
            while ((read = await request.Body.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > maxBytes)
                {
                    throw tooLarge;
                }

                buffer.Write(chunk, 0, read);
            }

            try
            {
                raw = new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
            }
            catch (DecoderFallbackException)
            {
                throw Malformed();
            }
        }

        if (Input.JsTrim(raw).Length == 0)
        {
            return optional ? JsonSerializer.SerializeToElement(new { }) : throw Problem.Invalid(Problem.BodyRequired);
        }

        // An empty body keeps its own message above; a body that does not say what it is, is refused.
        if (!json)
        {
            throw UnsupportedMediaType();
        }

        JsonElement parsed;
        try
        {
            using var document = JsonDocument.Parse(raw, Options);
            parsed = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            throw Malformed();
        }

        if (!JsonSafety.IsSafe(parsed) || !JsonSafety.WithinComplexity(parsed))
        {
            throw JsonSafety.IsSafe(parsed)
                ? Problem.Invalid("JSON payload exceeds permitted nesting depth or node count.")
                : Malformed();
        }

        return Input.RequireObject(parsed);
    }

    /// <summary>
    /// <c>readBoundedText()</c>: the raw UTF-8 body (for signature checks over the exact bytes), 413 above
    /// <paramref name="maxBytes"/>; an absent body is the empty string.
    /// </summary>
    public static async Task<string> ReadTextAsync(HttpRequest request, int maxBytes = DefaultMaxBytes, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tooLarge = new ForgeProblemException(413, "payload-too-large", $"Request exceeds {maxBytes / 1024} KB limit.");
        if (request.ContentLength > maxBytes)
        {
            throw tooLarge;
        }

        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await request.Body.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
        {
            if (buffer.Length + read > maxBytes)
            {
                throw tooLarge;
            }

            buffer.Write(chunk, 0, read);
        }

        try
        {
            return new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
        }
        catch (DecoderFallbackException)
        {
            throw Malformed();
        }
    }

    private static ForgeProblemException UnsupportedMediaType() =>
        new(415, "unsupported-media-type", "Request Content-Type must be application/json.");

    private static ForgeProblemException Malformed() => new(400, ProblemCodes.ValidationError, "Malformed JSON body.");
}
