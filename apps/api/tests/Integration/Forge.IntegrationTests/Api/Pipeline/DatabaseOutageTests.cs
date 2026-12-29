using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary><c>GET /api/v1/health</c> must report 503 with the BFF's exact problem body when PostgreSQL is unreachable.</summary>
public sealed class DatabaseOutageTests
{
    [Fact]
    public async Task Health_reports_503_service_unavailable()
    {
        await using var factory = new ForgeApiFactory("Host=127.0.0.1;Port=1;Database=forge;Username=nobody;Password=x;Timeout=2");
        using var client = factory.CreateApiClient();
        var response = await client.GetAsync("/api/v1/health");

        response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        response.Headers.RetryAfter!.Delta.Should().Be(TimeSpan.FromSeconds(5));
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.GetProperty("type").GetString().Should().Be("https://forge.invalid/problems/service-unavailable");
        body.GetProperty("title").GetString().Should().Be("Service Unavailable");
        body.GetProperty("detail").GetString().Should().Be("Database connectivity check failed.");
        body.GetProperty("instance").GetString().Should().Be("/api/v1/health");

        (await client.GetAsync("/healthz")).StatusCode.Should().Be(HttpStatusCode.OK, "liveness does not depend on the database");
        (await client.GetAsync("/readyz")).StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
    }
}
