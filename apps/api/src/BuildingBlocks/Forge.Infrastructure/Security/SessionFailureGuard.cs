using System.Collections.Concurrent;
using Forge.Infrastructure.Crypto;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Stops a client that keeps presenting made-up session cookies before it reaches the database (the burst limit alone
/// is counted per cookie). Failed sessions are counted per client address; past the limit, that address's sessions are
/// refused for the rest of the minute unless this process has seen them work. When the address is unknown ("direct"),
/// nothing is refused, because every client would share the count. Same rule as <c>sessionGuard</c> in
/// identity/credentials.ts. Per process, like <see cref="BurstThrottle"/>.
/// </summary>
public sealed class SessionFailureGuard(BurstThrottle throttle, IClock clock)
{
    public const int MaxFailuresPerMinute = 120;
    private const int MaxKnown = 10_000;
    private static readonly Duration KnownFor = Duration.FromMinutes(10);
    private readonly ConcurrentDictionary<string, Instant> _known = new(StringComparer.Ordinal);

    public ThrottleDecision Check(string address, string rawSession)
    {
        var open = new ThrottleDecision(true, 0, MaxFailuresPerMinute);
        if (address == ClientAddressResolver.Direct)
        {
            return open;
        }

        var decision = throttle.Peek(Key(address), MaxFailuresPerMinute);
        return !decision.Allowed && _known.TryGetValue(AppSecret.Hash(rawSession), out var until) && until > clock.GetCurrentInstant()
            ? open
            : decision;
    }

    public void Record(string address, string rawSession, bool valid)
    {
        if (address == ClientAddressResolver.Direct)
        {
            return;
        }

        var id = AppSecret.Hash(rawSession);
        if (!valid)
        {
            _known.TryRemove(id, out _);
            throttle.Hit(Key(address), MaxFailuresPerMinute, Duration.FromMinutes(1));
            return;
        }

        if (_known.Count >= MaxKnown)
        {
            _known.Clear();
        }

        _known[id] = clock.GetCurrentInstant() + KnownFor;
    }

    private static string Key(string address) => $"api:bad-session:ip:{address}";
}
