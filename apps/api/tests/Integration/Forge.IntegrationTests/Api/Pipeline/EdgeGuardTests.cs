using System.Net;
using Forge.Api.Pipeline;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary>With <c>Forge:Http:EdgeSecret</c> set, only requests marked by the edge Worker reach the API.</summary>
[Collection(ApiCollection.Name)]
public sealed class EdgeGuardTests(ApiDatabase database) : IAsyncLifetime
{
    private const string Secret = "edge-secret-0123456789-abcdefghijklmnop";
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, settings: new Dictionary<string, string> { ["Forge:Http:EdgeSecret"] = Secret });
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private Task<HttpResponseMessage> HealthAsync(string? marker)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/health");
        if (marker is not null)
        {
            request.Headers.Add(EdgeGuardMiddleware.HeaderName, marker);
        }

        return _client.SendAsync(request);
    }

    [Fact]
    public async Task Requests_from_the_edge_pass()
    {
        using var response = await HealthAsync(Secret);
        response.StatusCode.Should().NotBe(HttpStatusCode.Forbidden);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("edge-secret-0123456789-abcdefghijklmno")]
    [InlineData("edge-secret-0123456789-abcdefghijklmnopq")]
    public async Task Requests_around_the_edge_are_refused_before_routing(string? marker)
    {
        using var response = await HealthAsync(marker);
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        response.Content.Headers.ContentType!.ToString().Should().Be("application/problem+json; charset=utf-8");
        (await response.Content.ReadAsStringAsync()).Should().Contain("https://forge.invalid/problems/forbidden");
        response.Headers.Contains("X-Correlation-ID").Should().BeTrue();
    }

    [Fact]
    public async Task Probes_outside_the_api_are_not_guarded()
    {
        using var response = await _client.GetAsync(new Uri("/healthz", UriKind.Relative));
        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
