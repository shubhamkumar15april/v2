using Forge.Api.Problems;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Diagnostics;
using Npgsql;

namespace Forge.Api.Pipeline;

/// <summary>
/// Maps exceptions to problem responses exactly like <c>problemFor()</c> in dispatch.ts:
/// <see cref="ForgeProblemException"/> as-is; health failures → 503; SQLSTATE 23505/23P01 → 409 <c>conflict</c>;
/// 23514/22001/22007/22021 → 422 <c>validation-error</c>; connection failures → 503; anything else → 500.
/// Logs the route and SQLSTATE only (never bodies or credentials).
/// </summary>
public sealed class ForgeExceptionHandler(ILogger<ForgeExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        ArgumentNullException.ThrowIfNull(exception);
        var route = (httpContext.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? httpContext.Request.Path.Value;
        var health = route?.EndsWith("/health", StringComparison.Ordinal) == true;
        var problem = Map(exception, health);
        if (problem.Status >= 500 && exception is not ForgeProblemException)
        {
            var sqlState = (exception as PostgresException)?.SqlState;
            if (IsConnectionFailure(exception))
            {
                logger.LogError("Forge database connection failed {TraceId} {Route} {SqlState}", httpContext.TraceIdentifier, route, sqlState);
            }
            else
            {
                logger.LogError(exception, "Forge API request failed {TraceId} {Route} {SqlState}", httpContext.TraceIdentifier, route, sqlState);
            }
        }

        await ProblemResponses.WriteAsync(httpContext, problem).ConfigureAwait(false);
        return true;
    }

    public static ForgeProblemException Map(Exception exception, bool health)
    {
        ArgumentNullException.ThrowIfNull(exception);
        if (exception is ForgeProblemException problem)
        {
            return problem;
        }

        if (exception is BadHttpRequestException badRequest)
        {
            return badRequest.StatusCode == StatusCodes.Status413PayloadTooLarge
                ? new ForgeProblemException(413, "payload-too-large", "Request body is too large.")
                : new ForgeProblemException(400, ProblemCodes.ValidationError, "Malformed request.");
        }

        if (health)
        {
            return new ForgeProblemException(503, ProblemCodes.ServiceUnavailable, "Database connectivity check failed.");
        }

        if (IsConnectionFailure(exception))
        {
            return new ForgeProblemException(503, ProblemCodes.ServiceUnavailable, "Forge is temporarily unavailable.");
        }

        return (exception as PostgresException ?? exception.InnerException as PostgresException)?.SqlState switch
        {
            // A database put into read-only mode (forge-tools db lock, or the provider on a full disk) pauses writes.
            "25006" => new ForgeProblemException(503, ProblemCodes.ServicePaused, "The database is locked read-only. Your data is safe; changes are paused until an operator unlocks it."),
            "53100" => new ForgeProblemException(503, ProblemCodes.ServicePaused, "Database storage is full, so changes are paused to protect your data. Ask the owner to free space or raise the limit."),
            // No room rather than a bad request: too many connections, a lock held past lock_timeout, a statement stopped at
            // its time limit, a deadlock or a serialization conflict. Nothing was saved, so trying again is safe.
            "53300" or "55P03" or "57014" or "40P01" or "40001" => new ForgeProblemException(503, ProblemCodes.ServiceUnavailable, "Forge is busy right now. Please try again in a moment."),
            "23505" => new ForgeProblemException(409, ProblemCodes.Conflict, "A matching record already exists."),
            "23P01" => new ForgeProblemException(409, ProblemCodes.Conflict, "This change overlaps an existing record."),
            "23514" or "22001" or "22007" or "22021" =>
                new ForgeProblemException(422, ProblemCodes.ValidationError, "The supplied data violates a validation constraint."),
            _ => new ForgeProblemException(500, ProblemCodes.InternalError, "An unexpected error occurred."),
        };
    }

    /// <summary>Failures to obtain a connection (the BFF's <c>withDatabase</c> connect errors).</summary>
    private static bool IsConnectionFailure(Exception exception) =>
        exception is NpgsqlException { IsTransient: true } and not PostgresException
        || exception.InnerException is NpgsqlException { IsTransient: true } and not PostgresException
        || exception is TimeoutException;
}
