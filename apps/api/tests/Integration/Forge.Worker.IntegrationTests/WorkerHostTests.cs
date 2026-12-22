using System.Net;
using Forge.Infrastructure.Jobs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Forge.Worker.IntegrationTests;

/// <summary>
/// Boots the real Forge.Worker host (Hangfire server + dashboard) against PostgreSQL 17 with the restricted
/// forge_jobs role: schema installation, recurring maintenance registration and dashboard authorization.
/// </summary>
public sealed class WorkerHostTests : IAsyncLifetime
{
    private const string AppSecretValue = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw";

    private readonly ForgeTestDatabase _db = new();

    private WebApplicationFactory<Program> _worker = null!;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        _worker = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Forge:AppSecret", AppSecretValue);
            builder.UseSetting("Forge:Database:Runtime", _db.RuntimeConnection);
            builder.UseSetting("Forge:Database:Jobs", _db.JobsConnection);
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

    private Task<T?> ScalarAsync<T>(string sql) => _db.ScalarAsync<T>(sql);

    private async Task<string> SessionAsync(string role) =>
        (await _db.SeedSessionAsync(new SessionSeed { Role = role, TimeZone = "UTC" })).RawToken;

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
    public async Task Maintenance_runs_the_csharp_steps_as_forge_jobs_and_is_single_flight()
    {
        var branch = await _db.SeedBranchAsync($"Maint {Guid.NewGuid():N}");
        await using (var scope = _worker.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MaintenanceJob>().RunAsync(CancellationToken.None);
        }

        (await ScalarAsync<long>($"SELECT count(*) FROM forge.job_checkpoints WHERE job_type='ledger_reconciliation' AND branch_id='{branch}'")).Should().Be(1);
        (await ScalarAsync<string>($"SELECT status FROM forge.job_runs WHERE job_type='membership_lifecycle' AND branch_id='{branch}'")).Should().Be("completed");

        await using var holder = new NpgsqlConnection(_db.AdminConnection);
        await holder.OpenAsync();
        await using (var take = new NpgsqlCommand("SELECT pg_advisory_lock(hashtext('forge-maintenance'))", holder))
        {
            await take.ExecuteScalarAsync();
        }

        var before = await ScalarAsync<DateTime>("SELECT max(updated_at) FROM forge.job_checkpoints");
        await using (var scope = _worker.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MaintenanceJob>().RunAsync(CancellationToken.None);
        }

        (await ScalarAsync<DateTime>("SELECT max(updated_at) FROM forge.job_checkpoints")).Should().Be(before, "a held lock skips the run");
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
