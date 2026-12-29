using System.Globalization;
using Forge.Api.Problems;
using Forge.Infrastructure.Capacity;
using Forge.Infrastructure.Options;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Options;

namespace Forge.Api.Pipeline;

/// <summary>
/// Capacity thresholds for every <c>/api/*</c> request, whether .NET serves it or forwards it to the BFF:
/// <list type="bullet">
/// <item>Load shedding: past <c>MaxConcurrentRequests</c> in flight and <c>QueueLimit</c> waiting, new requests get
/// 503 <c>service-unavailable</c> with <c>Retry-After</c> at once instead of piling onto the database.</item>
/// <item>Write lock: while <see cref="CapacityMonitor"/> reports <see cref="CapacityLevel.Locked"/>, writes get 503
/// <c>service-paused</c>; reads, sign-in and sign-out keep working, so staff can still look things up.</item>
/// <item>Warning: any non-normal state is sent as <c>X-Forge-Capacity</c> so the app can show a banner.</item>
/// </list>
/// </summary>
public sealed class CapacityMiddleware : IDisposable
{
    public const string HeaderName = "X-Forge-Capacity";

    private static readonly TimeSpan QueueWait = TimeSpan.FromSeconds(10);

    /// <summary>Writes that stay open while locked: they only touch sessions and are needed to reach the read-only app.</summary>
    private static readonly string[] LockExemptPaths =
    [
        "/api/v1/auth/login", "/api/v1/auth/logout", "/api/v1/auth/mfa/challenge", "/api/v1/auth/otp/verify",
        "/api/v1/auth/switch-branch", "/api/v1/session",
    ];

    private readonly RequestDelegate _next;
    private readonly CapacityMonitor _monitor;
    private readonly SemaphoreSlim? _slots;
    private readonly int _queueLimit;
    private int _waiting;

    public CapacityMiddleware(RequestDelegate next, CapacityMonitor monitor, IOptions<ForgeOptions> options)
    {
        ArgumentNullException.ThrowIfNull(options);
        _next = next;
        _monitor = monitor;
        var capacity = options.Value.Capacity;
        _slots = capacity.MaxConcurrentRequests > 0 ? new SemaphoreSlim(capacity.MaxConcurrentRequests, capacity.MaxConcurrentRequests) : null;
        _queueLimit = capacity.QueueLimit;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var path = context.Request.Path;
        if (!path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase) || path.Equals("/api/v1/health", StringComparison.OrdinalIgnoreCase))
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        var status = _monitor.Current;
        if (status.HeaderValue is { } header)
        {
            context.Response.Headers[HeaderName] = header;
        }

        if (status.Level == CapacityLevel.Locked && IsWrite(context.Request.Method) && !IsLockExempt(path))
        {
            await WriteAsync(context, status, new ForgeProblemException(503, ProblemCodes.ServicePaused, status.PausedDetail, RetryAfter(60))).ConfigureAwait(false);
            return;
        }

        if (_slots is null)
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        if (!await _slots.WaitAsync(0, context.RequestAborted).ConfigureAwait(false))
        {
            if (Interlocked.Increment(ref _waiting) > _queueLimit)
            {
                Interlocked.Decrement(ref _waiting);
                await WriteAsync(context, status, Busy()).ConfigureAwait(false);
                return;
            }

            bool entered;
            try
            {
                entered = await _slots.WaitAsync(QueueWait, context.RequestAborted).ConfigureAwait(false);
            }
            finally
            {
                Interlocked.Decrement(ref _waiting);
            }

            if (!entered)
            {
                await WriteAsync(context, status, Busy()).ConfigureAwait(false);
                return;
            }
        }

        try
        {
            await _next(context).ConfigureAwait(false);
        }
        finally
        {
            _slots.Release();
        }
    }

    public void Dispose() => _slots?.Dispose();

    private static bool IsWrite(string method) =>
        !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));

    private static bool IsLockExempt(PathString path) =>
        Array.Exists(LockExemptPaths, exempt => path.Equals(exempt, StringComparison.OrdinalIgnoreCase));

    private static ForgeProblemException Busy() =>
        new(503, ProblemCodes.ServiceUnavailable, "Forge is busy right now. Please try again in a moment.", RetryAfter(5));

    private static Dictionary<string, string> RetryAfter(int seconds) =>
        new() { ["Retry-After"] = seconds.ToString(CultureInfo.InvariantCulture) };

    // ProblemResponses clears the response first, so the capacity header travels with the problem's own headers.
    private static Task WriteAsync(HttpContext context, CapacityStatus status, ForgeProblemException problem)
    {
        if (status.HeaderValue is not { } header)
        {
            return ProblemResponses.WriteAsync(context, problem);
        }

        var headers = new Dictionary<string, string>(problem.Headers, StringComparer.OrdinalIgnoreCase) { [HeaderName] = header };
        return ProblemResponses.WriteAsync(context, new ForgeProblemException(problem.Status, problem.Code, problem.Message, headers));
    }
}
