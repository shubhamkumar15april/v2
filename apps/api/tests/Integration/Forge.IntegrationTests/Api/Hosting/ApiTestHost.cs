using System.Net.Http.Headers;
using Forge.Api.Modules;
using Forge.Infrastructure.Crypto;
using Forge.IntegrationTests.Api.Contract;
using Forge.Modularity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Hosting;

/// <summary>Shared PostgreSQL 17 instance migrated with the real EF migrations (<see cref="ForgeTestDatabase"/>).</summary>
public sealed class ApiDatabase : ForgeTestDatabase
{
    public const string AppSecretValue = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw";

    /// <summary>Creates a branch, a user and a live session; returns the raw <c>forge_session</c> cookie value.</summary>
    public async Task<(string Token, string UserId, string BranchId)> CreateSessionAsync(
        string role = "owner", bool mustChangePassword = false, Guid? authUserId = null, Guid? authSessionId = null)
    {
        var seeded = await SeedSessionAsync(new SessionSeed
        {
            Role = role,
            MustChangePassword = mustChangePassword,
            AuthUserId = authUserId,
            AuthSessionId = authSessionId,
        });
        return (seeded.RawToken, seeded.UserId, seeded.BranchId);
    }

    /// <summary>Adds a live session for an existing user; returns its row id.</summary>
    public async Task<string> SeedSessionForAsync(string userId, string? sessionId = null)
    {
        var id = sessionId ?? AppSecret.Hash(AppSecret.NewToken());
        await ExecuteAsync(
            """
            INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,client_summary,auth_session_id)
            VALUES (@s,@u,now(),now(),now()+interval '30 minutes',now()+interval '8 hours','tests',gen_random_uuid())
            """,
            ("s", id), ("u", userId));
        return id;
    }
}

[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<ApiDatabase>
{
    public const string Name = "api";
}

/// <summary>The real Forge.Api host (Program) configured against the test database.</summary>
public sealed class ForgeApiFactory(
    string runtimeConnection,
    string? legacyBaseUrl = null,
    IReadOnlyDictionary<string, string>? settings = null,
    Action<IServiceCollection>? services = null)
    : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("Forge:AppSecret", ApiDatabase.AppSecretValue);
        builder.UseSetting("Forge:Database:Runtime", runtimeConnection);
        builder.UseSetting("Forge:Database:PoolMax", "5");
        builder.UseSetting("Forge:Supabase:RequireAuthBinding", "false");
        builder.UseSetting("Forge:LegacyBff:BaseUrl", legacyBaseUrl ?? string.Empty);
        builder.UseSetting("Forge:Migration:Modules:Health", "true");
        builder.UseSetting("Forge:Migration:Modules:Catalog", "true");
        builder.UseSetting("Forge:Migration:Modules:Classes", "true");
        builder.UseSetting("Forge:Migration:Modules:Leads", "true");
        builder.UseSetting("Forge:Migration:Modules:Portal", "true");
        builder.UseSetting("Forge:Migration:Modules:Workspaces", "true");
        builder.UseSetting("Forge:Migration:Modules:Biometrics", "true");
        builder.UseSetting("Forge:Migration:Modules:Integrations", "true");
        builder.UseSetting("Forge:Migration:Modules:Media", "true");
        builder.UseSetting("Forge:Migration:Modules:Operations", "true");
        builder.UseSetting("Forge:Migration:Modules:Reports", "true");
        builder.UseSetting("Forge:Migration:Modules:Privacy", "true");
        builder.UseSetting("Forge:Migration:Modules:Organization", "true");
        builder.UseSetting("Forge:Migration:Modules:Identity", "true");
        builder.UseSetting("Forge:Migration:Modules:Members", "true");
        builder.UseSetting("Forge:Migration:Modules:Memberships", "true");
        builder.UseSetting("Forge:Migration:Modules:Billing", "true");
        builder.UseSetting("Forge:Migration:Modules:Imports", "true");
        builder.UseSetting("Forge:Migration:Modules:Probe", "true");
        builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
        foreach (var (key, value) in settings ?? new Dictionary<string, string>())
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureTestServices(collection =>
        {
            collection.AddSingleton<IForgeModule, ProbeModule>();
            services?.Invoke(collection);
        });
    }

    /// <summary>
    /// A client without redirects or cookies. Every answer is compared with the contract, unless a stand-in for the
    /// legacy BFF may be the one answering.
    /// </summary>
    public HttpClient CreateApiClient() =>
        legacyBaseUrl is null ? CreateDefaultClient(new ResponseContractHandler()) : CreateDefaultClient();
}

internal static class RequestExtensions
{
    private static readonly AppSecret Secret = new(ApiDatabase.AppSecretValue);

    public static HttpRequestMessage WithSession(this HttpRequestMessage request, string token)
    {
        request.Headers.Add("Cookie", $"forge_session={token}");
        return request;
    }

    /// <summary>Adds a session cookie plus a valid double-submit CSRF pair, as the browser would send.</summary>
    public static HttpRequestMessage WithSessionAndCsrf(this HttpRequestMessage request, string token)
    {
        var csrf = AppSecret.NewToken();
        request.Headers.Add("Cookie", $"forge_session={token}; forge_csrf={csrf}");
        request.Headers.Add("X-CSRF-TOKEN", Secret.Sign($"csrf:{csrf}"));
        return request;
    }

    public static HttpRequestMessage Json(this HttpRequestMessage request, string body)
    {
        request.Content = new StringContent(body);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue(
            request.RequestUri!.OriginalString.EndsWith("/imports/members/preview", StringComparison.Ordinal) ? "text/csv" : "application/json");
        return request;
    }
}
