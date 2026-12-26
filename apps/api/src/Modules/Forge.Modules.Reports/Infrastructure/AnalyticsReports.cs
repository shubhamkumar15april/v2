using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Modules.Reports.Application.Analytics;
using Forge.Modules.Reports.Application.Insights;
using Forge.SharedKernel.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>
/// Client for the internal Python analytics service (platform/analytics.ts). Off unless <c>Forge:Analytics:Url</c> and
/// <c>Forge:Analytics:Token</c> are set. The address comes from the operator's settings, never from a user, and
/// redirects are not followed.
/// </summary>
internal sealed partial class AnalyticsReports(
    IHttpClientFactory httpClientFactory, IConfiguration configuration, ILogger<AnalyticsReports> logger) : IAnalyticsReports
{
    public const string HttpClientName = "forge-analytics";

    /// <summary>Two years of days, months and check-in hours come to well under 1 MB.</summary>
    private const int MaxAnswerBytes = 5_242_880;

    /// <summary>The largest whole number that JavaScript, the other backend's language, holds exactly.</summary>
    private const long MaxSafeInteger = 9_007_199_254_740_991;

    private static readonly TimeSpan ReadTimeout = TimeSpan.FromSeconds(2);

    public bool InsightsEnabled =>
        string.Equals(Setting("Insights"), "on", StringComparison.OrdinalIgnoreCase) && Setting("Url") is not null && Setting("Token") is not null;

    public Task<RollupTotals?> DailyTotalsAsync(
        AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken) =>
        ReadAsync("insights/daily-totals", Totals, session, fromDay, toDay, cancellationToken);

    public Task<RollupMonths?> MonthlyAccountsAsync(
        AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken) =>
        ReadAsync("insights/monthly", Months, session, fromDay, toDay, cancellationToken);

    public async Task<byte[]?> WorkbookAsync(
        AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken)
    {
        var file = await SendAsync("exports/summary.xlsx", session, fromDay, toDay, TimeSpan.FromSeconds(10), cancellationToken).ConfigureAwait(false);
        // An xlsx file is a zip file, which starts with "PK".
        return file is [0x50, 0x4b, ..] ? file : null;
    }

    private static RollupTotals? Totals(JsonElement body)
    {
        if (Money(body, "grossPaymentsMinor") is not { } gross || Money(body, "refundsMinor") is not { } refunds
            || Money(body, "netExpensesMinor") is not { } expenses || Count(body, "checkInsCount") is not { } checkIns
            || Text(body, "rolledUpAt") is not { } rolledUpAt || List(body, "attendanceSeries") is not { } series)
        {
            return null;
        }

        var points = new List<AttendancePoint>();
        foreach (var point in series)
        {
            if (Text(point, "day") is not { } day || !DayFormat().IsMatch(day) || Count(point, "count") is not { } count)
            {
                return null;
            }

            points.Add(new AttendancePoint(day, count));
        }

        return new RollupTotals(new CashTotals(gross, refunds), expenses, checkIns, points, rolledUpAt);
    }

    /// <summary>The months as facts; null when a field is missing or the methods do not add up to the month's payments.</summary>
    private static RollupMonths? Months(JsonElement body)
    {
        if (Text(body, "rolledUpAt") is not { } rolledUpAt || List(body, "months") is not { } months)
        {
            return null;
        }

        var facts = new List<MonthlyAccountFact>();
        foreach (var m in months)
        {
            if (Text(m, "month") is not { } month || !MonthFormat().IsMatch(month) || List(m, "paymentMethods") is not { } methods
                || Money(m, "grossPaymentsMinor") is not { } gross || Money(m, "refundsMinor") is not { } refunds
                || Money(m, "netExpensesMinor") is not { } expenses)
            {
                return null;
            }

            var paid = 0L;
            foreach (var p in methods)
            {
                if (Text(p, "method") is not { } method || Money(p, "amountMinor") is not { } amount)
                {
                    return null;
                }

                paid += amount;
                facts.Add(new MonthlyAccountFact(month, "payment", method, amount));
            }

            if (paid != gross)
            {
                return null;
            }

            facts.Add(new MonthlyAccountFact(month, "refund", null, refunds));
            facts.Add(new MonthlyAccountFact(month, "expense", null, expenses));
        }

        return new RollupMonths(facts, rolledUpAt);
    }

    private static JsonElement? Field(JsonElement parent, string name, JsonValueKind kind) =>
        parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out var value) && value.ValueKind == kind ? value : null;

    private static string? Text(JsonElement parent, string name) => Field(parent, name, JsonValueKind.String)?.GetString();

    private static JsonElement.ArrayEnumerator? List(JsonElement parent, string name) => Field(parent, name, JsonValueKind.Array)?.EnumerateArray();

    private static long? Money(JsonElement parent, string name) =>
        Field(parent, name, JsonValueKind.Number) is { } value && value.TryGetInt64(out var amount) && amount is >= -MaxSafeInteger and <= MaxSafeInteger
            ? amount
            : null;

    private static int? Count(JsonElement parent, string name) => Money(parent, name) is { } count and >= 0 and <= int.MaxValue ? (int)count : null;

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}\z", RegexOptions.CultureInvariant | RegexOptions.ECMAScript)]
    private static partial Regex DayFormat();

    [GeneratedRegex(@"^\d{4}-\d{2}\z", RegexOptions.CultureInvariant | RegexOptions.ECMAScript)]
    private static partial Regex MonthFormat();

    private string? Setting(string name) => configuration[$"Forge:Analytics:{name}"]?.Trim() is { Length: > 0 } value ? value : null;

    /// <summary>A JSON answer for exactly the asked window, checked field by field: a wrong one must never become a figure.</summary>
    private async Task<T?> ReadAsync<T>(
        string path, Func<JsonElement, T?> parse, AuthenticatedSession session, string fromDay, string toDay, CancellationToken cancellationToken)
        where T : class
    {
        if (await SendAsync(path, session, fromDay, toDay, ReadTimeout, cancellationToken).ConfigureAwait(false) is not { } bytes)
        {
            return null;
        }

        T? answer = null;
        try
        {
            using var document = JsonDocument.Parse(bytes);
            var body = document.RootElement;
            answer = Text(body, "fromDay") == fromDay && Text(body, "toDay") == toDay ? parse(body) : null;
        }
        catch (JsonException)
        {
            // Reported below, like any other unexpected body.
        }

        if (answer is null)
        {
            LogUnavailable(logger, path, "unexpected body");
        }

        return answer;
    }

    private async Task<byte[]?> SendAsync(
        string path, AuthenticatedSession session, string fromDay, string toDay, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (Setting("Url")?.TrimEnd('/') is not { } url || Setting("Token") is not { } token)
        {
            return null;
        }

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(timeout);
        try
        {
            using var request = new HttpRequestMessage(
                HttpMethod.Get, string.Create(CultureInfo.InvariantCulture, $"{url}/v1/{path}?from={fromDay}&to={toDay}"));
            request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {token}");
            request.Headers.TryAddWithoutValidation("X-Forge-Role", session.Role);
            request.Headers.TryAddWithoutValidation("X-Forge-Branch", session.BranchId);
            // A service behind Cloudflare Access also wants a service token (docs/runbooks/analytics-production.md).
            if (Setting("AccessClientId") is { } accessId && Setting("AccessClientSecret") is { } secret)
            {
                request.Headers.TryAddWithoutValidation("CF-Access-Client-Id", accessId);
                request.Headers.TryAddWithoutValidation("CF-Access-Client-Secret", secret);
            }

            using var response = await httpClientFactory.CreateClient(HttpClientName)
                .SendAsync(request, HttpCompletionOption.ResponseHeadersRead, limit.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                LogUnavailable(logger, path, ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture));
                return null;
            }

            await response.Content.LoadIntoBufferAsync(MaxAnswerBytes, limit.Token).ConfigureAwait(false);
            return await response.Content.ReadAsByteArrayAsync(limit.Token).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or UriFormatException or InvalidOperationException
            || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            LogUnavailable(logger, path, ex.GetType().Name);
            return null;
        }
    }

    [LoggerMessage(EventId = 7301, Level = LogLevel.Warning, Message = "Forge analytics gave no answer for {Path}: {Reason}")]
    private static partial void LogUnavailable(ILogger logger, string path, string reason);
}
