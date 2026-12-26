using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using NodaTime;

namespace Forge.Modularity;

/// <summary>
/// <c>csvDownload()</c> (api/csv.ts): RFC 4180 rows with every field quoted, CRLF line ends, and spreadsheet-formula
/// neutralization: a string that starts (after BOMs and whitespace) with <c>= + @ -</c>, or with a tab or carriage
/// return, gets a leading apostrophe. Streamed in chunks of 128 rows, after a byte order mark: Excel reads a CSV as UTF-8
/// only when it starts with one.
/// </summary>
public static partial class CsvDownload
{
    public static IResult Create(string filename, IEnumerable<IReadOnlyList<object?>> rows)
    {
        ArgumentNullException.ThrowIfNull(filename);
        ArgumentNullException.ThrowIfNull(rows);
        return Create(filename, ToAsync(rows));
    }

    /// <summary>Streams rows as they arrive (large exports read with <c>ISqlExecutor.StreamAsync</c>).</summary>
    public static IResult Create(string filename, IAsyncEnumerable<IReadOnlyList<object?>> rows)
    {
        ArgumentNullException.ThrowIfNull(filename);
        ArgumentNullException.ThrowIfNull(rows);
        var safeName = UnsafeFileNameCharacters().Replace(filename, "_");
        return new CsvResult(safeName, rows);
    }

    /// <summary>One CSV line (with CRLF) for <paramref name="row"/>.</summary>
    public static string Line(IReadOnlyList<object?> row)
    {
        ArgumentNullException.ThrowIfNull(row);
        return string.Join(',', row.Select(Field)) + "\r\n";
    }

    private static string Field(object? value)
    {
        var text = value switch
        {
            null => string.Empty,
            string s => s,
            bool b => b ? "true" : "false",
            Instant instant => instant.ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
            DateTimeOffset offset => offset.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
            IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString() ?? string.Empty,
        };
        var stripped = text.TrimStart('﻿');
        var escaped = value is string && (FormulaPrefix().IsMatch(stripped) || (stripped.Length > 0 && stripped[0] is '\t' or '\r')) ? "'" + text : text;
        return "\"" + escaped.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";
    }

    // JavaScript's \s, which differs from .NET's (it includes U+FEFF and excludes U+0085).
    [GeneratedRegex("^[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*[=+@-]")]
    private static partial Regex FormulaPrefix();

    [GeneratedRegex("[^a-zA-Z0-9_.-]")]
    private static partial Regex UnsafeFileNameCharacters();

    private static async IAsyncEnumerable<IReadOnlyList<object?>> ToAsync(IEnumerable<IReadOnlyList<object?>> rows)
    {
        foreach (var row in rows)
        {
            yield return row;
        }

        await Task.CompletedTask.ConfigureAwait(false);
    }

    private sealed class CsvResult(string filename, IAsyncEnumerable<IReadOnlyList<object?>> rows) : IResult
    {
        public async Task ExecuteAsync(HttpContext httpContext)
        {
            ArgumentNullException.ThrowIfNull(httpContext);
            var response = httpContext.Response;
            response.ContentType = "text/csv; charset=utf-8";
            response.Headers.ContentDisposition = $"attachment; filename=\"{filename}\"";
            var chunk = new StringBuilder("\uFEFF");
            var count = 0;
            await foreach (var row in rows.WithCancellation(httpContext.RequestAborted).ConfigureAwait(false))
            {
                chunk.Append(Line(row));
                if (++count % 128 == 0)
                {
                    await response.WriteAsync(chunk.ToString(), httpContext.RequestAborted).ConfigureAwait(false);
                    chunk.Clear();
                }
            }

            if (chunk.Length > 0)
            {
                await response.WriteAsync(chunk.ToString(), httpContext.RequestAborted).ConfigureAwait(false);
            }
        }
    }
}
