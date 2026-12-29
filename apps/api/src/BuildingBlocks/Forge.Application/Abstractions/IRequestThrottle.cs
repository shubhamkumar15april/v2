namespace Forge.Application.Abstractions;

/// <summary>Whether a throttle bucket is per client address or shared by every caller.</summary>
public enum ThrottleScope
{
    Ip,
    Global,
}

/// <summary>
/// <c>throttle()</c> (identity/credentials.ts): a per-minute attempt counter in <c>forge.auth_throttles</c>, shared by
/// every API instance. The limit is clamped to 1–10; above it the call fails with 429 <c>rate-limit-exceeded</c> and
/// <c>Retry-After: 60</c>. Runs on the current unit of work, so a rolled-back transaction also rolls back the attempt.
/// </summary>
public interface IRequestThrottle
{
    Task<int> HitAsync(string key, string subject, int maxAttempts, ThrottleScope scope, CancellationToken cancellationToken);

    /// <summary>
    /// <c>attemptsToday()</c>: how often <see cref="HitAsync"/> counted this in the last day (global scope), for what a limit
    /// per minute alone would still let somebody guess.
    /// </summary>
    Task<int> AttemptsTodayAsync(string key, string subject, CancellationToken cancellationToken);
}
