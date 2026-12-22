using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary>
/// Strangler-fig behavior: migrated operations are served by .NET; everything else is forwarded unchanged to the
/// legacy Next.js BFF with the browser-facing Host, cookies and forwarding headers intact.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class CoexistenceTests(ApiDatabase database) : IAsyncLifetime
{
    private WebApplication _legacy = null!;
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public async ValueTask InitializeAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        _legacy = builder.Build();
        _legacy.Map("/{**path}", (HttpRequest request) => Results.Json(new
        {
            served = "legacy-bff",
            path = request.Path.Value,
            query = request.QueryString.Value,
            method = request.Method,
            host = request.Headers.Host.ToString(),
            cookie = request.Headers.Cookie.ToString(),
            csrf = request.Headers["X-CSRF-TOKEN"].ToString(),
            forwardedProto = request.Headers["X-Forwarded-Proto"].ToString(),
            forwardedHost = request.Headers["X-Forwarded-Host"].ToString(),
        }));
        await _legacy.StartAsync();
        var address = _legacy.Urls.Single();

        _factory = new ForgeApiFactory(database.RuntimeConnection, address);
        _client = _factory.CreateApiClient();
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
        await _legacy.StopAsync();
        await _legacy.DisposeAsync();
    }

    [Fact]
    public async Task Unmigrated_operation_is_forwarded_with_original_host_and_credentials()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/legacy/probe?limit=5");
        request.Headers.Host = "forge.example.com";
        request.Headers.Add("Cookie", "forge_session=abc; forge_csrf=def");
        request.Headers.Add("X-CSRF-TOKEN", "signed");
        var response = await _client.SendAsync(request);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.GetProperty("served").GetString().Should().Be("legacy-bff");
        body.GetProperty("path").GetString().Should().Be("/api/v1/legacy/probe");
        body.GetProperty("query").GetString().Should().Be("?limit=5");
        body.GetProperty("method").GetString().Should().Be("POST");
        body.GetProperty("host").GetString().Should().Be("forge.example.com");
        body.GetProperty("cookie").GetString().Should().Be("forge_session=abc; forge_csrf=def");
        body.GetProperty("csrf").GetString().Should().Be("signed");
        body.GetProperty("forwardedHost").GetString().Should().Be("forge.example.com");
    }

    [Fact]
    public async Task Migrated_operation_is_served_by_dotnet()
    {
        var body = JsonDocument.Parse(await _client.GetStringAsync("/api/v1/health")).RootElement;
        body.TryGetProperty("served", out _).Should().BeFalse();
        body.GetProperty("database").GetString().Should().Be("connected");
    }

    [Fact]
    public async Task Request_guards_still_apply_before_forwarding()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/members");
        request.Headers.Add("X-Method-Override", "DELETE");
        (await _client.SendAsync(request)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }
}
