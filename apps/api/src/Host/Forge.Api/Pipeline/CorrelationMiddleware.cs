using Forge.Modularity;
using Serilog.Context;

namespace Forge.Api.Pipeline;

/// <summary>
/// Assigns a random UUID correlation id per request (<c>traceId</c> in the BFF), exposes it as
/// <c>X-Correlation-ID</c> on API responses and pushes it into the Serilog log context.
/// </summary>
public sealed class CorrelationMiddleware(RequestDelegate next)
{
    public const string HeaderName = "X-Correlation-ID";

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        context.TraceIdentifier = Guid.NewGuid().ToString("D");
        if (ApiPaths.IsApi(context.Request.Path))
        {
            context.Response.OnStarting(() =>
            {
                context.Response.Headers[HeaderName] = context.TraceIdentifier;
                return Task.CompletedTask;
            });
        }

        using (LogContext.PushProperty("CorrelationId", context.TraceIdentifier))
        {
            await next(context).ConfigureAwait(false);
        }
    }
}
