using System.Net.Http.Headers;
using Forge.Api.Modules;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Forge.Api.Tests;

/// <summary>Shared PostgreSQL 17 instance migrated with the real EF migrations.</summary>
public sealed class ApiDatabase : IAsyncLifetime
{
    public const string AppSecretValue = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw";
    private const string RuntimePassword = "runtime-test-password-0123456789abcdef";

    private readonly PostgreSqlContainer _container = new PostgreSqlBuilder("postgres:17-alpine")
        .WithDatabase("forge").WithUsername("postgres").WithPassword("postgres").Build();

    public string AdminConnection { get; private set; } = string.Empty;

    public string RuntimeConnection =>
        new NpgsqlConnectionStringBuilder(AdminConnection) { Username = "forge_runtime", Password = RuntimePassword }.ConnectionString;

    public async ValueTask InitializeAsync()
    {
        await _container.StartAsync();
        AdminConnection = _container.GetConnectionString();
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, AdminConnection);
        await using (var db = new ForgeDbContext(options.Options))
        {
            await db.Database.MigrateAsync();
        }

        await ExecuteAsync($"ALTER ROLE forge_runtime PASSWORD '{RuntimePassword}'");
    }

    public async ValueTask DisposeAsync() => await _container.DisposeAsync();

    public async Task ExecuteAsync(string sql, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(AdminConnection);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Creates a branch, a user and a live session; returns the raw <c>forge_session</c> cookie value.</summary>
    public async Task<(string Token, string UserId, string BranchId)> CreateSessionAsync(
        string role = "owner", bool mustChangePassword = false, Guid? authUserId = null, Guid? authSessionId = null)
    {
        var branch = $"br_{Guid.NewGuid():N}";
        var user = $"usr_{Guid.NewGuid():N}";
        await ExecuteAsync(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES (@b,@name,'Asia/Kolkata','INR','IN',4,true,1,now());
            INSERT INTO auth.users (id,email) SELECT @auth::uuid,@email WHERE @auth::uuid IS NOT NULL ON CONFLICT (id) DO NOTHING;
            INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at,auth_user_id)
            VALUES (@u,@email,'Probe User',@role,'active',@mcp,0,'stamp',false,1,now(),@auth::uuid);
            INSERT INTO forge.user_branches (user_id,branch_id) VALUES (@u,@b);
            """,
            ("b", branch), ("name", $"Branch {branch}"), ("u", user), ("email", $"{user}@example.com"), ("role", role), ("mcp", mustChangePassword), ("auth", authUserId));
        var token = AppSecret.NewToken();
        await ExecuteAsync(
            """
            INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,client_summary,auth_session_id)
            VALUES (@id,@u,now(),now(),now()+interval '30 minutes',now()+interval '12 hours','tests',coalesce(@sid::uuid,gen_random_uuid()))
            """,
            ("id", AppSecret.Hash(token)), ("u", user), ("sid", authSessionId));
        return (token, user, branch);
    }
}

[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<ApiDatabase>
{
    public const string Name = "api";
}

/// <summary>The real Forge.Api host (Program) configured against the test database.</summary>
public sealed class ForgeApiFactory(string runtimeConnection, string? legacyBaseUrl = null, IReadOnlyDictionary<string, string>? settings = null)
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
        builder.UseSetting("Forge:Migration:Modules:Probe", "true");
        builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
        foreach (var (key, value) in settings ?? new Dictionary<string, string>())
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureTestServices(services => services.AddSingleton<IForgeModule, ProbeModule>());
    }

    public HttpClient CreateApiClient() => CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false });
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
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        return request;
    }
}
