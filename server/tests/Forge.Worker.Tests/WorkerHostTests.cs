using System.Net;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Forge.Worker.Tests;

/// <summary>
/// Boots the real Forge.Worker host (Hangfire server + dashboard) against PostgreSQL 17 with the restricted
/// forge_jobs role: schema installation, recurring maintenance registration and dashboard authorization.
/// </summary>
public sealed class WorkerHostTests : IAsyncLifetime
{
    private const string AppSecretValue = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw";
    private const string RuntimePassword = "runtime-test-password-0123456789abcdef";
    private const string JobsPassword = "jobs-test-password-0123456789abcdef";

    private readonly PostgreSqlContainer _db = new PostgreSqlBuilder("postgres:17-alpine")
        .WithDatabase("forge").WithUsername("postgres").WithPassword("postgres").Build();

    private WebApplicationFactory<Program> _worker = null!;

    public async ValueTask InitializeAsync()
    {
        await _db.StartAsync();
        var options = new DbContextOptionsBuilder<ForgeDbContext>();
        ForgeDbContextOptions.Configure(options, _db.GetConnectionString());
        await using (var context = new ForgeDbContext(options.Options))
        {
            await context.Database.MigrateAsync();
            await RolePasswords.SetAsync(context, "forge_runtime", RuntimePassword);
            await RolePasswords.SetAsync(context, "forge_jobs", JobsPassword);
        }

        _worker = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Forge:AppSecret", AppSecretValue);
            builder.UseSetting("Forge:Database:Runtime", Connection("forge_runtime", RuntimePassword));
            builder.UseSetting("Forge:Database:Jobs", Connection("forge_jobs", JobsPassword));
            builder.UseSetting("Forge:Supabase:RequireAuthBinding", "false");
            builder.UseSetting("Forge:Jobs:Maintenance:Enabled", "true");
            builder.UseSetting("Forge:Jobs:Dashboard:Enabled", "true");
            builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
        });
    }

    public async ValueTask DisposeAsync()
    {
        await _worker.DisposeAsync();
        await _db.DisposeAsync();
    }

    private string Connection(string user, string password) =>
        new NpgsqlConnectionStringBuilder(_db.GetConnectionString()) { Username = user, Password = password }.ConnectionString;

    private async Task<T?> ScalarAsync<T>(string sql, params (string Name, object Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(_db.GetConnectionString());
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        var result = await command.ExecuteScalarAsync();
        return result is null or DBNull ? default : (T)result;
    }

    private async Task<string> SessionAsync(string role)
    {
        var branch = $"br_{Guid.NewGuid():N}";
        var user = $"usr_{Guid.NewGuid():N}";
        var token = AppSecret.NewToken();
        await using var connection = new NpgsqlConnection(_db.GetConnectionString());
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES (@b,@b,'UTC','INR','IN',4,true,1,now());
            INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at)
            VALUES (@u,@u||'@example.com','Ops',@role,'active',false,0,'s',false,1,now());
            INSERT INTO forge.user_branches (user_id,branch_id) VALUES (@u,@b);
            INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,client_summary,auth_session_id)
            VALUES (@id,@u,now(),now(),now()+interval '30 minutes',now()+interval '12 hours','tests',gen_random_uuid());
            """,
            connection);
        command.Parameters.AddWithValue("b", branch);
        command.Parameters.AddWithValue("u", user);
        command.Parameters.AddWithValue("role", role);
        command.Parameters.AddWithValue("id", AppSecret.Hash(token));
        await command.ExecuteNonQueryAsync();
        return token;
    }

    private async Task<HttpResponseMessage> DashboardAsync(string? token)
    {
        using var client = _worker.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false });
        using var request = new HttpRequestMessage(HttpMethod.Get, "/ops/jobs");
        if (token is not null)
        {
            request.Headers.Add("Cookie", $"forge_session={token}");
        }

        return await client.SendAsync(request);
    }

    [Fact]
    public async Task Worker_boots_installs_hangfire_schema_as_forge_jobs_and_registers_maintenance()
    {
        using var client = _worker.CreateClient();
        (await client.GetAsync("/healthz")).StatusCode.Should().Be(HttpStatusCode.OK);

        var deadline = DateTime.UtcNow.AddSeconds(20);
        long servers = 0;
        while (DateTime.UtcNow < deadline && (servers = await ScalarAsync<long>("SELECT count(*) FROM hangfire.server")) == 0)
        {
            await Task.Delay(250);
        }

        servers.Should().BeGreaterThan(0, "the Hangfire server must start and heartbeat");
        (await ScalarAsync<string>("SELECT tableowner FROM pg_tables WHERE schemaname='hangfire' AND tablename='job'")).Should().Be("forge_jobs");
        (await ScalarAsync<long>("SELECT count(*) FROM hangfire.set WHERE key='recurring-jobs' AND value='forge-maintenance'"))
            .Should().Be(1);
        (await ScalarAsync<string>("SELECT value FROM hangfire.hash WHERE key='recurring-job:forge-maintenance' AND field='Cron'"))
            .Should().Be("*/15 * * * *");
    }

    [Fact]
    public async Task Dashboard_requires_a_management_session()
    {
        using (var anonymous = await DashboardAsync(null))
        {
            anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }

        using (var member = await DashboardAsync(await SessionAsync("reception")))
        {
            member.StatusCode.Should().Be(HttpStatusCode.Forbidden, "signed in, but not management");
        }

        using (var manager = await DashboardAsync(await SessionAsync("manager")))
        {
            manager.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        using var owner = await DashboardAsync(await SessionAsync("owner"));
        owner.StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.Content.ReadAsStringAsync()).Should().Contain("Forge jobs");
    }
}
