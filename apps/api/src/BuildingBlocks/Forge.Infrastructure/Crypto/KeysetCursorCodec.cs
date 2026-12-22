using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// Port of api/pagination.ts. Cursor = base64url(JSON {branch, filter, after}) + "." + HMAC signature.
/// Cursors minted by either backend are accepted by the other.
/// </summary>
internal sealed class KeysetCursorCodec(AppSecret secret, ICurrentSession currentSession) : IKeysetCursorCodec
{
    private const int MaxCursorLength = 1400;
    private const int MaxQueryLength = 120;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public TAfter? Decode<TAfter>(string? rawCursor, string filter)
        where TAfter : class
    {
        if (string.IsNullOrEmpty(rawCursor))
        {
            return null;
        }

        try
        {
            var parts = rawCursor.Split('.');
            if (parts.Length != 2 || parts[0].Length == 0 || parts[1].Length == 0 || rawCursor.Length > MaxCursorLength
                || !AppSecret.SafeEquals(parts[1], secret.Sign(parts[0])))
            {
                throw new FormatException();
            }

            var data = JsonNode.Parse(Encoding.UTF8.GetString(Base64Url.Decode(parts[0]))) as JsonObject
                ?? throw new FormatException();
            var branch = data["branch"]?.GetValueKind() == JsonValueKind.String ? data["branch"]!.GetValue<string>() : null;
            var cursorFilter = data["filter"]?.GetValueKind() == JsonValueKind.String ? data["filter"]!.GetValue<string>() : null;
            if (branch != currentSession.Require().BranchId || cursorFilter != filter || data["after"] is not JsonObject after)
            {
                throw new FormatException();
            }

            return after.Deserialize<TAfter>(Json) ?? throw new FormatException();
        }
        catch (Exception ex) when (ex is FormatException or JsonException or InvalidOperationException or ArgumentException)
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, "Malformed or filter-mismatched pagination cursor.");
        }
    }

    public string SealRaw(IReadOnlyList<KeyValuePair<string, string>> fields)
    {
        ArgumentNullException.ThrowIfNull(fields);
        var payloadJson = "{" + string.Join(',', fields.Select(f => Forge.Infrastructure.Json.JsCompatibleJson.Quote(f.Key) + ':' + Forge.Infrastructure.Json.JsCompatibleJson.Quote(f.Value))) + "}";
        var payload = Base64Url.Encode(Encoding.UTF8.GetBytes(payloadJson));
        return $"{payload}.{secret.Sign(payload)}";
    }

    public string OpenRaw(string rawCursor)
    {
        ArgumentNullException.ThrowIfNull(rawCursor);
        var parts = rawCursor.Split('.');
        if (parts.Length != 2 || parts[0].Length == 0 || parts[1].Length == 0 || rawCursor.Length > MaxCursorLength
            || !AppSecret.SafeEquals(parts[1], secret.Sign(parts[0])))
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, "Malformed or filter-mismatched pagination cursor.");
        }

        try
        {
            return Encoding.UTF8.GetString(Base64Url.Decode(parts[0]));
        }
        catch (FormatException)
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, "Malformed or filter-mismatched pagination cursor.");
        }
    }

    public string FilterKey(params object?[] parts)
    {
        ArgumentNullException.ThrowIfNull(parts);
        return "[" + string.Join(',', parts.Select(FilterPart)) + "]";
    }

    /// <summary>One JSON.stringify element: null, a quoted string, true/false, or an integer.</summary>
    private static string FilterPart(object? part) => part switch
    {
        null => "null",
        string text => Forge.Infrastructure.Json.JsCompatibleJson.Quote(text),
        bool flag => flag ? "true" : "false",
        int or long => Convert.ToString(part, System.Globalization.CultureInfo.InvariantCulture)!,
        _ => throw new ArgumentException($"Unsupported cursor filter part: {part.GetType().Name}", nameof(part)),
    };

    public KeysetPage<TRow> Finalize<TRow, TAfter>(List<TRow> rows, int pageSize, string filter, Func<TRow, TAfter> toCursor)
        where TAfter : class
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(toCursor);
        var hasMore = rows.Count > pageSize;
        if (hasMore)
        {
            rows.RemoveAt(rows.Count - 1);
        }

        if (!hasMore || rows.Count == 0)
        {
            return new KeysetPage<TRow>(rows, null);
        }

        var payloadJson = new JsonObject
        {
            ["branch"] = currentSession.Require().BranchId,
            ["filter"] = filter,
            ["after"] = JsonSerializer.SerializeToNode(toCursor(rows[^1]), Json),
        }.ToJsonString();
        var payload = Base64Url.Encode(Encoding.UTF8.GetBytes(payloadJson));
        return new KeysetPage<TRow>(rows, $"{payload}.{secret.Sign(payload)}");
    }

    public string? IlikePattern(string? raw)
    {
        if (raw is null)
        {
            return null;
        }

        if (raw.Contains('\0', StringComparison.Ordinal))
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, "Invalid search query.");
        }

        var q = raw.Trim();
        if (q.Length > MaxQueryLength)
        {
            q = q[..MaxQueryLength];
        }

        if (q.Length == 0)
        {
            return null;
        }

        var escaped = new StringBuilder(q.Length + 2).Append('%');
        foreach (var c in q)
        {
            if (c is '\\' or '%' or '_')
            {
                escaped.Append('\\');
            }

            escaped.Append(c);
        }

        return escaped.Append('%').ToString();
    }
}
