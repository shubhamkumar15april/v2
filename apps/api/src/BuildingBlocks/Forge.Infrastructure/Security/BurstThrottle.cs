using System.Collections.Concurrent;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <summary>
/// In-memory fixed-window limiter, behavior-identical to <c>burstThrottle()</c> (identity/credentials.ts):
/// the window starts at the first request of a key, the bucket map is pruned above 10,000 keys (oldest windows last), and
/// <c>Retry-After</c> is the remaining window rounded up (minimum 1 s). Per process, like the BFF.
/// </summary>
public sealed class BurstThrottle(IClock clock)
{
    private const int PruneAbove = 10_000;
    private const int PruneTo = 8_000;
    private readonly ConcurrentDictionary<string, Bucket> _buckets = new(StringComparer.Ordinal);

    /// <param name="key">Whose requests are counted.</param>
    /// <param name="maxRequests">Allowed in one window.</param>
    /// <param name="window">Starts at the first request.</param>
    /// <param name="cost">How much this request counts for.</param>
    public ThrottleDecision Hit(string key, int maxRequests, Duration window, int cost = 1)
    {
        var now = clock.GetCurrentInstant();
        if (_buckets.Count > PruneAbove)
        {
            Prune(now);
        }

        var bucket = _buckets.AddOrUpdate(
            key,
            _ => new Bucket(cost, now + window),
            (_, current) => current.ResetAt <= now ? new Bucket(cost, now + window) : current with { Count = current.Count + cost });

        if (bucket.Count > maxRequests)
        {
            var retry = (int)Math.Max(1, Math.Ceiling((bucket.ResetAt - now).TotalSeconds));
            return new ThrottleDecision(false, retry, 0);
        }

        return new ThrottleDecision(true, 0, Math.Max(0, maxRequests - bucket.Count));
    }

    /// <summary>Whether the key has used up its window, without counting a request.</summary>
    public ThrottleDecision Peek(string key, int maxRequests)
    {
        var now = clock.GetCurrentInstant();
        return _buckets.TryGetValue(key, out var bucket) && bucket.ResetAt > now && bucket.Count >= maxRequests
            ? new ThrottleDecision(false, (int)Math.Max(1, Math.Ceiling((bucket.ResetAt - now).TotalSeconds)), 0)
            : new ThrottleDecision(true, 0, maxRequests);
    }

    public void Clear() => _buckets.Clear();

    private void Prune(Instant now)
    {
        foreach (var (key, bucket) in _buckets)
        {
            if (bucket.ResetAt <= now)
            {
                _buckets.TryRemove(key, out _);
            }

            if (_buckets.Count <= PruneTo)
            {
                break;
            }
        }

        // Still full of running windows (a flood from many addresses): drop the oldest, never every count at once.
        if (_buckets.Count > PruneAbove)
        {
            foreach (var (key, _) in _buckets.ToArray().OrderBy(b => b.Value.ResetAt).Take(_buckets.Count - PruneTo))
            {
                _buckets.TryRemove(key, out _);
            }
        }
    }

    private sealed record Bucket(int Count, Instant ResetAt);
}

/// <summary>Outcome of a throttle check.</summary>
public readonly record struct ThrottleDecision(bool Allowed, int RetryAfterSeconds, int Remaining);
