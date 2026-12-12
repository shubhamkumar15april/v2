using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Domain.Identity;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Infrastructure.Tests;

/// <summary>Vectors produced by executing the TypeScript BFF (server/tests/vectors/generate-vectors.mjs).</summary>
internal static class ParityVectors
{
    private static readonly Lazy<JsonElement> Root = new(() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "vectors", "parity-vectors.json"))).RootElement);

    public static JsonElement Get(string path)
    {
        var current = Root.Value;
        foreach (var part in path.Split('.'))
        {
            current = current.GetProperty(part);
        }

        return current;
    }

    public static string AppSecretValue => Get("appSecret").GetString()!;
}

internal static class TestOptions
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

internal sealed class FakeClock(Instant now) : IClock
{
    public Instant Now { get; set; } = now;

    public Instant GetCurrentInstant() => Now;

    public void Advance(Duration duration) => Now += duration;
}

internal sealed class FakeCurrentSession(AuthenticatedSession? session, string traceId = "trace-test") : ICurrentSession
{
    public AuthenticatedSession? Session { get; set; } = session;

    public string TraceId { get; } = traceId;

    public static AuthenticatedSession For(string branchId, string userId = "usr_test", string role = "owner") =>
        new("sid", userId, role, branchId, "Main", "Test User", "test@example.com", Instant.FromUtc(2030, 1, 1, 0, 0),
            false, null, null, null, null);
}

internal sealed class TestHostEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = Environments.Development;

    public string ApplicationName { get; set; } = "Forge.Tests";

    public string ContentRootPath { get; set; } = AppContext.BaseDirectory;

    public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } =
        new Microsoft.Extensions.FileProviders.NullFileProvider();
}

internal sealed class NoHttpClientFactory : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => throw new InvalidOperationException("No outbound HTTP expected in this test.");
}
