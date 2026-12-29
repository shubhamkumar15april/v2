using System.Net;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Security;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary>Made-up session cookies are stopped before the database, without shutting out sessions that work.</summary>
[Collection(ApiCollection.Name)]
public sealed class ThrottleTests(ApiDatabase database)
{
    /// <summary>Calls an operation that allows ten runs a minute until it answers 429.</summary>
    internal static async Task ShouldLimitAsync(Func<Task<HttpStatusCode>> call)
    {
        // Twice the limit plus one: the count is per calendar minute, which may turn over on the way.
        for (var i = 0; i < 21; i++)
        {
            if (await call() == HttpStatusCode.TooManyRequests)
            {
                return;
            }
        }

        Assert.Fail("The operation is not limited to ten runs a minute.");
    }

    /// <summary>The in-memory server has no peer address; behind a real proxy there always is one.</summary>
    internal sealed class ProxyPeer : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((context, proceed) =>
            {
                context.Connection.RemoteIpAddress = IPAddress.Loopback;
                return proceed(context);
            });
            next(app);
        };
    }

    private static async Task<HttpStatusCode> SessionReadAsync(HttpClient client, string token, string address)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(token);
        request.Headers.Add("CF-Connecting-IP", address);
        request.Headers.Add("X-Forwarded-For", address);
        using var response = await client.SendAsync(request);
        return response.StatusCode;
    }

    [Fact]
    public async Task An_address_that_keeps_guessing_sessions_is_refused_but_its_working_session_is_not()
    {
        await using var factory = new ForgeApiFactory(
            database.RuntimeConnection,
            settings: new Dictionary<string, string> { ["Forge:Http:TrustProxy"] = "true" },
            services: s => s.AddSingleton<IStartupFilter, ProxyPeer>());
        using var client = factory.CreateApiClient();
        const string guesser = "203.0.113.7";
        var working = (await database.CreateSessionAsync()).Token;
        (await SessionReadAsync(client, working, guesser)).Should().Be(HttpStatusCode.OK);

        for (var i = 0; i < SessionFailureGuard.MaxFailuresPerMinute; i++)
        {
            (await SessionReadAsync(client, AppSecret.NewToken(), guesser)).Should().Be(HttpStatusCode.Unauthorized);
        }

        (await SessionReadAsync(client, AppSecret.NewToken(), guesser)).Should().Be(HttpStatusCode.TooManyRequests);
        (await SessionReadAsync(client, working, guesser)).Should().Be(HttpStatusCode.OK, "a session seen working is not affected");
        (await SessionReadAsync(client, AppSecret.NewToken(), "203.0.113.8")).Should().Be(HttpStatusCode.Unauthorized, "other addresses are not affected");
    }

    [Fact]
    public async Task An_unknown_address_is_never_refused_for_other_clients_failures()
    {
        await using var factory = new ForgeApiFactory(database.RuntimeConnection);
        using var client = factory.CreateApiClient();
        for (var i = 0; i <= SessionFailureGuard.MaxFailuresPerMinute; i++)
        {
            (await SessionReadAsync(client, AppSecret.NewToken(), "203.0.113.9")).Should().Be(HttpStatusCode.Unauthorized);
        }
    }

    [Fact]
    public async Task Malformed_session_cookies_share_the_address_limit()
    {
        await using var factory = new ForgeApiFactory(database.RuntimeConnection);
        using var client = factory.CreateApiClient();
        var limited = false;
        for (var i = 0; i < 400 && !limited; i++)
        {
            limited = await SessionReadAsync(client, $"junk-{i}", "203.0.113.10") == HttpStatusCode.TooManyRequests;
        }

        limited.Should().BeTrue();
    }
}
