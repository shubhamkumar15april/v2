using System.Text.Json;
using Forge.Infrastructure.Observability;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Routing;

namespace Forge.Api.Problems;

/// <summary>
/// Writes RFC 7807 bodies in the exact shape of <c>problemBody()</c> (dispatch.ts):
/// <c>{ type, title, status, detail, instance, traceId }</c> with <c>application/problem+json; charset=utf-8</c>.
/// </summary>
public static partial class ProblemResponses
{
    public const string ContentType = "application/problem+json; charset=utf-8";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Node.js <c>http.STATUS_CODES</c> reason phrases (the BFF uses these as <c>title</c>).</summary>
    private static readonly Dictionary<int, string> NodeTitles = new()
    {
        [400] = "Bad Request",
        [401] = "Unauthorized",
        [402] = "Payment Required",
        [403] = "Forbidden",
        [404] = "Not Found",
        [405] = "Method Not Allowed",
        [406] = "Not Acceptable",
        [408] = "Request Timeout",
        [409] = "Conflict",
        [410] = "Gone",
        [411] = "Length Required",
        [412] = "Precondition Failed",
        [413] = "Payload Too Large",
        [414] = "URI Too Long",
        [415] = "Unsupported Media Type",
        [422] = "Unprocessable Entity",
        [423] = "Locked",
        [424] = "Failed Dependency",
        [428] = "Precondition Required",
        [429] = "Too Many Requests",
        [431] = "Request Header Fields Too Large",
        [500] = "Internal Server Error",
        [501] = "Not Implemented",
        [502] = "Bad Gateway",
        [503] = "Service Unavailable",
        [504] = "Gateway Timeout",
    };

    public static string Title(int status) => NodeTitles.TryGetValue(status, out var title) ? title : "Error";

    public static async Task WriteAsync(HttpContext context, ForgeProblemException problem)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(problem);
        var response = context.Response;
        if (response.HasStarted)
        {
            return;
        }

        // Keep cookies set earlier in the request (for example clearing an invalid session), as context.finalize() does.
        var cookies = response.Headers.SetCookie;
        response.Clear();
        if (cookies.Count > 0)
        {
            response.Headers.SetCookie = cookies;
        }

        RecordSecurityEvent(context, problem);
        ApplyNoStoreHeaders(context);
        foreach (var (name, value) in problem.Headers)
        {
            response.Headers[name] = value;
        }

        // Every 503 says when to come back, as in dispatch.ts: a paused database needs an operator, a busy one seconds.
        if (problem.Status == StatusCodes.Status503ServiceUnavailable && !response.Headers.ContainsKey("Retry-After"))
        {
            response.Headers.RetryAfter = problem.Code == ProblemCodes.ServicePaused ? "60" : "5";
        }

        response.StatusCode = problem.Status;
        response.ContentType = ContentType;
        var body = new ProblemBody(
            $"{ProblemCodes.TypeBaseUri}{problem.Code}",
            Title(problem.Status),
            problem.Status,
            problem.Message,
            context.Request.Path.Value ?? string.Empty,
            context.TraceIdentifier);
        await JsonSerializer.SerializeAsync(response.Body, body, Json, context.RequestAborted).ConfigureAwait(false);
    }

    /// <summary>Headers every BFF response carries (<c>makeContext()</c> in api/context.ts).</summary>
    public static void ApplyNoStoreHeaders(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var headers = context.Response.Headers;
        headers.CacheControl = "private, no-store, no-cache, must-revalidate";
        headers.Pragma = "no-cache";
        headers.XContentTypeOptions = "nosniff";
        headers["X-Correlation-ID"] = context.TraceIdentifier;
    }

    private sealed record ProblemBody(string Type, string Title, int Status, string Detail, string Instance, string TraceId);

    /// <summary>
    /// Security audit trail for refused requests: the <c>forge.security.events</c> metric plus one structured
    /// <c>Forge.Security</c> log line (code, method, route template, trace id). Never the raw path, query, body,
    /// cookies or client address, so nothing personal reaches Grafana.
    /// </summary>
    private static void RecordSecurityEvent(HttpContext context, ForgeProblemException problem)
    {
        var method = context.Request.Method;
        if (!ForgeTelemetry.RecordSecurityEvent(problem.Code, method))
        {
            return;
        }

        var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "(unmatched)";
        var logger = context.RequestServices?.GetService<ILoggerFactory>()?.CreateLogger("Forge.Security");
        if (logger is not null)
        {
            LogSecurityEvent(logger, problem.Code, problem.Status, method, route);
        }
    }

    [LoggerMessage(EventId = 7101, Level = LogLevel.Warning, Message = "Security event {Code} ({Status}) on {Method} {Route}")]
    private static partial void LogSecurityEvent(ILogger logger, string code, int status, string method, string route);
}
