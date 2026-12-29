using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Requests made with an API key (<c>Authorization: Bearer frg_key_…</c>). Port of api/public-api.ts: finds the key,
/// counts the request against its minute limit and daily quota in one PostgreSQL row (so they hold across instances)
/// and checks its scope. A key acts for one branch with the reception role.
/// </summary>
public sealed partial class ApiKeyAuthenticator(ISqlExecutor sql, PermissionMode mode)
{
    public const string KeyPrefix = "frg_key_";

    private const string FindSql =
        """
        SELECT k.id, k.name, k.scopes, k.requests_per_minute, k.requests_per_day, k.expires_at, b.id, b.name, b.currency, b.time_zone,
          EXISTS(SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')
        FROM forge.api_keys k JOIN forge.branches b ON b.id=k.branch_id
        WHERE (k.secret_hash=$1::text OR (k.previous_secret_hash=$1::text AND k.previous_expires_at>now()))
          AND k.revoked_at IS NULL AND k.expires_at>now()
        """;

    private const string CountSql =
        """
        INSERT INTO forge.api_key_usage AS u (api_key_id,day,requests,refused,minute,minute_requests)
        VALUES ($1::text,(now() AT TIME ZONE 'UTC')::date,1,0,date_trunc('minute',now()),1)
        ON CONFLICT (api_key_id,day) DO UPDATE SET
          minute=excluded.minute,
          minute_requests=CASE WHEN u.minute=excluded.minute THEN u.minute_requests+1 ELSE 1 END,
          requests=u.requests+CASE WHEN u.minute=excluded.minute AND u.minute_requests>=$2::int THEN 0 ELSE 1 END,
          refused=u.refused+CASE WHEN u.minute=excluded.minute AND u.minute_requests>=$2::int THEN 1 ELSE 0 END
        RETURNING requests, minute_requests,
          ceil(extract(epoch FROM date_trunc('minute',now())+interval '1 minute'-now()))::int,
          ceil(extract(epoch FROM date_trunc('day',now() AT TIME ZONE 'UTC')+interval '1 day'-(now() AT TIME ZONE 'UTC')))::int
        """;

    /// <summary>The key a request presents, or null. Another kind of Authorization header is not ours and is ignored.</summary>
    public static string? Presented(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var match = Bearer().Match(request.Headers.Authorization.ToString().Trim());
        return match.Success && match.Groups[1].Value.StartsWith(KeyPrefix, StringComparison.Ordinal) ? match.Groups[1].Value : null;
    }

    public static bool HasValidShape(string key) => Shape().IsMatch(key);

    public static ForgeProblemException InvalidKey() => new(
        401, ProblemCodes.InvalidApiKey, "The API key is not valid, has expired or was revoked.",
        new Dictionary<string, string> { ["WWW-Authenticate"] = "Bearer" });

    public static ForgeProblemException NotPublic() => new(403, ProblemCodes.OperationNotPublic, "This operation is not part of the public API.");

    public async Task<AuthenticatedSession> AuthenticateAsync(HttpContext context, string key, string? scope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        var session = await sql.QuerySingleAsync(
                FindSql,
                [AppSecret.Hash(key)],
                r => new AuthenticatedSession(
                    string.Empty, ApiKeyGrant.UserPrefix + r.GetString(0), Roles.Reception, r.GetString(6), r.GetString(7), r.GetString(8), r.GetString(9),
                    r.GetBoolean(10), r.GetString(1), string.Empty, r.GetFieldValue<Instant>(5), false, null, null, null, null)
                {
                    ApiKey = new ApiKeyGrant(r.GetString(0), r.GetString(1), r.GetFieldValue<string[]>(2), r.GetInt32(3), r.GetInt32(4), 0),
                    Access = KeyAccess(r.GetString(6)),
                },
                cancellationToken).ConfigureAwait(false)
            ?? throw InvalidKey();
        var grant = session.ApiKey!;
        var requestsToday = await CountAsync(context.Response, grant, cancellationToken).ConfigureAwait(false);
        if (scope is not null && !grant.Scopes.Contains(scope, StringComparer.Ordinal))
        {
            throw new ForgeProblemException(403, ProblemCodes.InsufficientScope, $"This API key needs the scope {scope}.");
        }

        return session with { ApiKey = grant with { RequestsToday = requestsToday } };
    }

    /// <summary>A key works like the front desk of its branch, with nothing switched on or off.</summary>
    private SessionAccess KeyAccess(string branchId) => SessionAccess.Of(Roles.Reception, null, mode) with
    {
        Permissions = PermissionCatalogue.Effective(mode, Roles.Reception, [new RoleGrant(Roles.Reception, branchId, new Dictionary<string, bool>())]),
    };

    /// <summary>Refused requests do not use up the daily quota, unless the quota itself is what refuses them.</summary>
    private async Task<int> CountAsync(HttpResponse response, ApiKeyGrant key, CancellationToken ct)
    {
        var (requests, minute, minuteLeft, dayLeft) = await sql.QuerySingleAsync(
                CountSql, [key.Id, key.RequestsPerMinute], r => (r.GetInt32(0), r.GetInt32(1), r.GetInt32(2), r.GetInt32(3)), ct)
            .ConfigureAwait(false);
        response.Headers["RateLimit-Limit"] = Text(key.RequestsPerMinute);
        response.Headers["RateLimit-Remaining"] = Text(Math.Max(0, key.RequestsPerMinute - minute));
        response.Headers["RateLimit-Reset"] = Text(minuteLeft);
        // A little spread, so that clients refused together do not all come back in the same second.
        if (minute > key.RequestsPerMinute)
        {
            throw Refused("This API key has reached its requests a minute. Try again shortly.", minuteLeft + RandomNumberGenerator.GetInt32(5));
        }

        return requests > key.RequestsPerDay
            ? throw Refused("This API key has used its requests for today (UTC).", dayLeft + RandomNumberGenerator.GetInt32(60))
            : requests;
    }

    private static ForgeProblemException Refused(string detail, int retryAfter) =>
        new(429, ProblemCodes.RateLimitExceeded, detail, new Dictionary<string, string> { ["Retry-After"] = Text(retryAfter) });

    private static string Text(int value) => value.ToString(CultureInfo.InvariantCulture);

    [GeneratedRegex(@"^Bearer\s+(\S+)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Bearer();

    [GeneratedRegex("^frg_key_[A-Za-z0-9_-]{43}$", RegexOptions.CultureInvariant)]
    private static partial Regex Shape();
}
