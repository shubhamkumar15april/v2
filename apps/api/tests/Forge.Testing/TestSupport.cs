using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.SharedKernel.Identity;
using Forge.Testing.Vectors;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Testing;

public static class TestOptions
{
    public static ForgeOptions Create(Action<ForgeOptions>? configure = null)
    {
        var options = new ForgeOptions { AppSecret = ParityVectors.AppSecretValue };
        options.Supabase.RequireAuthBinding = false;
        configure?.Invoke(options);
        return options;
    }

    public static IOptions<ForgeOptions> Wrap(ForgeOptions options) => Microsoft.Extensions.Options.Options.Create(options);

    public static AppSecret Secret() => new(ParityVectors.AppSecretValue);
}

public sealed class FakeClock(Instant now) : IClock
{
    public Instant Now { get; set; } = now;

    public Instant GetCurrentInstant() => Now;

    public void Advance(Duration duration) => Now += duration;
}

public sealed class FakeCurrentSession(AuthenticatedSession? session, string traceId = "trace-test") : ICurrentSession
{
    public AuthenticatedSession? Session { get; set; } = session;

    public string TraceId { get; } = traceId;

    public static AuthenticatedSession For(string branchId, string userId = "usr_test", string role = "owner") =>
        new("sid", userId, role, branchId, "Main", "INR", "Asia/Kolkata", false, "Test User", "test@example.com", Instant.FromUtc(2030, 1, 1, 0, 0),
            false, null, null, null, null);
}

public sealed class TestHostEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = Environments.Development;

    public string ApplicationName { get; set; } = "Forge.Tests";

    public string ContentRootPath { get; set; } = AppContext.BaseDirectory;

    public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } =
        new Microsoft.Extensions.FileProviders.NullFileProvider();
}

public sealed class NoHttpClientFactory : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => throw new InvalidOperationException("No outbound HTTP expected in this test.");
}
