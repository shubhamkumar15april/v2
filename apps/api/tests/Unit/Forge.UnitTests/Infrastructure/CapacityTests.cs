using System.Text.Json;
using Forge.Api.Pipeline;
using Forge.Infrastructure.Capacity;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Forge.UnitTests.Infrastructure;

public sealed class CapacityTests
{
    private const long MiB = 1024 * 1024;

    private static CapacityOptions Limit(int mb = 100, bool writeLock = false) =>
        new() { DatabaseSizeLimitMb = mb, WarnPercent = 80, LockPercent = 95, WriteLock = writeLock };

    private static CapacitySample Sample(long bytes, int connections = 10, bool readOnly = false) =>
        new(bytes, connections, 100, readOnly);

    [Theory]
    [InlineData(10, CapacityLevel.Normal, null)]
    [InlineData(79, CapacityLevel.Normal, null)]
    [InlineData(80, CapacityLevel.Warning, "database-size")]
    [InlineData(94, CapacityLevel.Warning, "database-size")]
    [InlineData(95, CapacityLevel.Locked, "database-size")]
    [InlineData(120, CapacityLevel.Locked, "database-size")]
    public void Database_size_warns_then_locks(int usedMb, CapacityLevel level, string? reason)
    {
        var status = CapacityEvaluator.Evaluate(Sample(usedMb * MiB), Limit());
        status.Level.Should().Be(level);
        status.Reason.Should().Be(reason);
    }

    [Fact]
    public void A_size_lock_lifts_only_below_the_release_margin()
    {
        var locked = CapacityEvaluator.Evaluate(Sample(96 * MiB), Limit());
        CapacityEvaluator.Evaluate(Sample(94 * MiB), Limit(), locked).Level.Should().Be(CapacityLevel.Locked);
        CapacityEvaluator.Evaluate(Sample(93 * MiB), Limit(), locked).Level.Should().Be(CapacityLevel.Locked);
        CapacityEvaluator.Evaluate(Sample(92 * MiB), Limit(), locked).Level.Should().Be(CapacityLevel.Warning);
    }

    [Fact]
    public void Manual_and_database_locks_win_over_everything()
    {
        CapacityEvaluator.Evaluate(null, Limit(writeLock: true)).Should().Match<CapacityStatus>(s => s.Level == CapacityLevel.Locked && s.Reason == "maintenance");
        CapacityEvaluator.Evaluate(Sample(1, readOnly: true), Limit()).Should().Match<CapacityStatus>(s => s.Level == CapacityLevel.Locked && s.Reason == "database-read-only");
        CapacityEvaluator.Evaluate(Sample(1, readOnly: true), Limit(0)).Level.Should().Be(CapacityLevel.Locked);
    }

    [Fact]
    public void Connections_only_warn_and_no_limit_means_no_size_check()
    {
        CapacityEvaluator.Evaluate(Sample(1, connections: 85), Limit()).Should().Match<CapacityStatus>(s => s.Level == CapacityLevel.Warning && s.Reason == "connections");
        CapacityEvaluator.Evaluate(Sample(10_000 * MiB), Limit(0)).Level.Should().Be(CapacityLevel.Normal);
        CapacityEvaluator.Evaluate(null, Limit()).Should().Be(CapacityStatus.Unknown);
    }

    [Fact]
    public void Header_and_messages_name_the_reason()
    {
        CapacityStatus.Unknown.HeaderValue.Should().BeNull();
        CapacityEvaluator.Evaluate(Sample(96 * MiB), Limit()).HeaderValue.Should().Be("locked; reason=database-size");
        CapacityEvaluator.Evaluate(Sample(85 * MiB), Limit()).HeaderValue.Should().Be("warning; reason=database-size");
        CapacityEvaluator.Evaluate(null, Limit(writeLock: true)).PausedDetail.Should().Contain("maintenance");
    }

    [Fact]
    public void Options_validation_rejects_inverted_thresholds()
    {
        var validator = new ForgeOptionsValidator();
        var options = new ForgeOptions { AppSecret = new string('a', 64) };
        options.Capacity.WarnPercent = 96;
        validator.Validate(options).Errors.Should().Contain(e => e.ErrorMessage.Contains("WarnPercent", StringComparison.Ordinal));
        options.Capacity.WarnPercent = 80;
        options.Capacity.DatabaseSizeLimitMb = -1;
        validator.Validate(options).Errors.Should().Contain(e => e.ErrorMessage.Contains("DatabaseSizeLimitMb", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("25006", 503, "service-paused")]
    [InlineData("53100", 503, "service-paused")]
    [InlineData("53300", 503, "service-unavailable")]
    [InlineData("55P03", 503, "service-unavailable")]
    [InlineData("57014", 503, "service-unavailable")]
    [InlineData("40P01", 503, "service-unavailable")]
    [InlineData("40001", 503, "service-unavailable")]
    public void Read_only_and_full_databases_pause_instead_of_failing(string sqlState, int status, string code)
    {
        var problem = ForgeExceptionHandler.Map(new PostgresException("x", "ERROR", "ERROR", sqlState), health: false);
        problem.Status.Should().Be(status);
        problem.Code.Should().Be(code);
    }

    [Fact]
    public async Task Writes_are_paused_while_reads_and_sign_in_continue()
    {
        using var middleware = Middleware(new CapacityOptions { WriteLock = true }, _ => Task.CompletedTask);

        var write = await RunAsync(middleware, "POST", "/api/v1/members");
        write.StatusCode.Should().Be(503);
        write.Headers.RetryAfter.ToString().Should().Be("60");
        write.Headers[CapacityMiddleware.HeaderName].ToString().Should().Be("locked; reason=maintenance");
        JsonDocument.Parse(await BodyAsync(write)).RootElement.GetProperty("type").GetString().Should().Be("https://forge.invalid/problems/service-paused");

        (await RunAsync(middleware, "GET", "/api/v1/members")).StatusCode.Should().Be(200);
        (await RunAsync(middleware, "POST", "/api/v1/auth/login")).StatusCode.Should().Be(200);
        (await RunAsync(middleware, "PATCH", "/api/v1/auth/login/../../members")).StatusCode.Should().Be(503);
        (await RunAsync(middleware, "POST", "/hangfire/jobs")).StatusCode.Should().Be(200);
        var health = await RunAsync(middleware, "GET", "/api/v1/health");
        health.Headers.ContainsKey(CapacityMiddleware.HeaderName).Should().BeFalse();
    }

    [Fact]
    public async Task Requests_beyond_the_concurrency_limit_and_queue_are_shed()
    {
        var gate = new TaskCompletionSource();
        using var middleware = Middleware(new CapacityOptions { MaxConcurrentRequests = 1, QueueLimit = 0 }, _ => gate.Task);

        var first = RunAsync(middleware, "GET", "/api/v1/members");
        var shed = await RunAsync(middleware, "GET", "/api/v1/members");
        shed.StatusCode.Should().Be(503);
        shed.Headers.RetryAfter.ToString().Should().Be("5");
        (await BodyAsync(shed)).Should().Contain("service-unavailable");

        gate.SetResult();
        (await first).StatusCode.Should().Be(200);
        (await RunAsync(middleware, "GET", "/api/v1/members")).StatusCode.Should().Be(200);
    }

    private static CapacityMiddleware Middleware(CapacityOptions capacity, RequestDelegate next)
    {
        var options = new ForgeOptions { Capacity = capacity };
        var monitor = new CapacityMonitor(new StaticOptionsMonitor(options), new ForgeDataSources(Options.Create(options)), NullLogger<CapacityMonitor>.Instance);
        return new CapacityMiddleware(next, monitor, Options.Create(options));
    }

    private static async Task<HttpResponse> RunAsync(CapacityMiddleware middleware, string method, string path)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = method;
        context.Request.Path = path;
        context.Response.Body = new MemoryStream();
        await middleware.InvokeAsync(context);
        return context.Response;
    }

    private static async Task<string> BodyAsync(HttpResponse response)
    {
        response.Body.Position = 0;
        using var reader = new StreamReader(response.Body);
        return await reader.ReadToEndAsync();
    }

    private sealed class StaticOptionsMonitor(ForgeOptions value) : IOptionsMonitor<ForgeOptions>
    {
        public ForgeOptions CurrentValue => value;

        public ForgeOptions Get(string? name) => value;

        public IDisposable? OnChange(Action<ForgeOptions, string?> listener) => null;
    }
}
