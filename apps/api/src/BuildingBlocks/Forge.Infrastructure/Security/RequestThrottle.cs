using System.Globalization;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;

namespace Forge.Infrastructure.Security;

/// <inheritdoc cref="IRequestThrottle"/>
internal sealed class RequestThrottle(ISqlExecutor sql, AppSecret secret, ClientAddressResolver addresses, IHttpContextAccessor http) : IRequestThrottle
{
    private const string HitSql = """
        INSERT INTO forge.auth_throttles (bucket, minute, attempts)
        VALUES ($1, date_trunc('minute',now()), 1)
        ON CONFLICT (bucket, minute) DO UPDATE SET attempts=least(11,auth_throttles.attempts+1)
        RETURNING attempts
        """;

    public async Task<int> HitAsync(string key, string subject, int maxAttempts, ThrottleScope scope, CancellationToken cancellationToken)
    {
        var address = scope == ThrottleScope.Global ? "global"
            : http.HttpContext is { } context ? addresses.Resolve(context) : ClientAddressResolver.Direct;
        var limit = Math.Clamp(maxAttempts, 1, 10);
        var attempts = await sql.QuerySingleAsync(HitSql, [secret.Sign($"rate:{address}:{key}:{subject}")], row => row.GetInt32(0), cancellationToken)
            .ConfigureAwait(false);
        if (attempts == 0)
        {
            attempts = 1;
        }

        if (attempts > limit)
        {
            throw new ForgeProblemException(
                429,
                ProblemCodes.RateLimitExceeded,
                "Maximum attempts per minute exceeded. Try again shortly.",
                new Dictionary<string, string> { ["Retry-After"] = 60.ToString(CultureInfo.InvariantCulture) });
        }

        return attempts;
    }

    public Task<int> AttemptsTodayAsync(string key, string subject, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT coalesce(sum(attempts),0)::int FROM forge.auth_throttles
            WHERE bucket=$1 AND minute>now()-interval '1 day'
            """,
            [secret.Sign($"rate:global:{key}:{subject}")],
            row => row.GetInt32(0),
            cancellationToken);
}
