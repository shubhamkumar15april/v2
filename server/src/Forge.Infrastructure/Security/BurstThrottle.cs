using System.Collections.Concurrent;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <summary>
/// In-memory fixed-window limiter, behavior-identical to <c>burstThrottle()</c> (identity/credentials.ts):
/// the window starts at the first request of a key, the bucket map is pruned above 10,000 keys, and
/// <c>Retry-After</c> is the remaining window rounded up (minimum 1 s). Per process, like the BFF.
/// </summary>
public sealed class BurstThrottle(IClock clock)
{
    private const int PruneAbove = 10_000;
    private const int PruneTo = 8_000;
    private readonly ConcurrentDictionary<string, Bucket> _buckets = new(StringComparer.Ordinal);

    public ThrottleDecision Hit(string key, int maxRequests, Duration window)
    {
        var now = clock.GetCurrentInstant();
        if (_buckets.Count > PruneAbove)
        {
            Prune(now);
        }

        var bucket = _buckets.AddOrUpdate(
            key,
            _ => new Bucket(1, now + window),
            (_, current) => current.ResetAt <= now ? new Bucket(1, now + window) : current with { Count = current.Count + 1 });

        if (bucket.Count > maxRequests)
        {
            var retry = (int)Math.Max(1, Math.Ceiling((bucket.ResetAt - now).TotalSeconds));
            return new ThrottleDecision(false, retry, 0);
        }

        return new ThrottleDecision(true, 0, Math.Max(0, maxRequests - bucket.Count));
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

        if (_buckets.Count > PruneAbove)
        {
            _buckets.Clear();
        }
    }

    private sealed record Bucket(int Count, Instant ResetAt);
}

/// <summary>Outcome of a throttle check.</summary>
public readonly record struct ThrottleDecision(bool Allowed, int RetryAfterSeconds, int Remaining);
